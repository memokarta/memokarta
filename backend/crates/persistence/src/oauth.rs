use mind_domain::{Approval, Authorization, Error, OAuthClient, Result, User, digest, now};
use sqlx::Row;

use crate::{DbResult, Store, accounts::user, decode, encode};

const MAX_OAUTH_CLIENTS: i64 = 10_000;

impl Store {
    pub async fn register_client(&mut self, client: &OAuthClient) -> Result<()> {
        sqlx::query(
            "DELETE FROM oauth_clients
             WHERE created_at < $1
               AND NOT EXISTS (SELECT 1 FROM agents WHERE client_id = oauth_clients.id)
               AND NOT EXISTS (SELECT 1 FROM oauth_codes WHERE client_id = oauth_clients.id)",
        )
        .bind(now() - 7 * mind_domain::DAY)
        .execute(&mut *self.tx)
        .await
        .db()?;

        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM oauth_clients")
            .fetch_one(&mut *self.tx)
            .await
            .db()?;

        if count >= MAX_OAUTH_CLIENTS {
            return Err(Error::Conflict(
                "Client registration limit reached",
            ));
        }

        sqlx::query("INSERT INTO oauth_clients (id, name, redirects, created_at) VALUES ($1,$2,$3,$4)")
            .bind(&client.id)
            .bind(&client.name)
            .bind(encode(&client.redirects)?)
            .bind(now())
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn client(&mut self, id: &str) -> Result<OAuthClient> {
        let row =
            sqlx::query("SELECT id, name, redirects FROM oauth_clients WHERE id = $1")
                .bind(id)
                .fetch_one(&mut *self.tx)
                .await
                .db()?;

        Ok(OAuthClient {
            id: row.try_get("id").db()?,
            name: row.try_get("name").db()?,
            redirects: decode(&row.try_get::<String, _>("redirects").db()?)?,
        })
    }

    pub async fn save_code(
        &mut self,
        user: &User,
        auth: &Authorization,
        code: &str,
    ) -> Result<()> {
        sqlx::query("DELETE FROM oauth_codes WHERE expires_at <= $1")
            .bind(now())
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query(
            "INSERT INTO oauth_codes
             (code_hash, client_id, user_id, workspace_id, scopes, challenge, redirect_uri, expires_at, account_access)
             VALUES ($1,$2,$3,COALESCE(NULLIF($4, ''), (SELECT id FROM workspaces WHERE personal_user = $3)),
                     $5,$6,$7,$8,$9)",
        )
        .bind(digest(code))
        .bind(&auth.client_id)
        .bind(&user.id)
        .bind(&auth.workspace_id)
        .bind(encode(&auth.scopes)?)
        .bind(&auth.challenge)
        .bind(&auth.redirect_uri)
        .bind(now() + 120_000)
        .bind(i64::from(auth.workspace_id.is_empty()))
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn consume_code(
        &mut self,
        code: &str,
        client_id: &str,
        redirect: &str,
        challenge: &str,
    ) -> Result<Approval> {
        let row = sqlx::query(
            "DELETE FROM oauth_codes
             WHERE code_hash = $1 AND client_id = $2 AND redirect_uri = $3
               AND challenge = $4 AND expires_at > $5
             RETURNING user_id, CASE WHEN account_access = 1 THEN '' ELSE workspace_id END AS workspace_id, scopes",
        )
        .bind(digest(code))
        .bind(client_id)
        .bind(redirect)
        .bind(challenge)
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::Unauthenticated)?;

        let client = self.client(client_id).await?;
        let owner =
            sqlx::query("SELECT id AS user_id, email, name FROM users WHERE id = $1")
                .bind(row.try_get::<String, _>("user_id").db()?)
                .fetch_one(&mut *self.tx)
                .await
                .db()?;

        Ok(Approval {
            user: user(&owner)?,
            client,
            authorization: Authorization {
                client_id: client_id.to_owned(),
                redirect_uri: redirect.to_owned(),
                challenge: challenge.to_owned(),
                workspace_id: row.try_get("workspace_id").db()?,
                scopes: decode(&row.try_get::<String, _>("scopes").db()?)?,
            },
        })
    }
}

impl Store {
    pub async fn save_refresh(&mut self, connection: &str, token: &str) -> Result<()> {
        sqlx::query("UPDATE agents SET grant_until = $1 WHERE id = $2")
            .bind(now() + 30 * mind_domain::DAY)
            .bind(connection)
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query("INSERT INTO refresh_tokens (token_hash, agent_id) VALUES ($1,$2)")
            .bind(digest(token))
            .bind(connection)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn rotate(
        &mut self,
        old: &str,
        client: &str,
        access: &str,
        expiry: i64,
    ) -> Result<Option<mind_domain::McpConnection>> {
        let hash = digest(old);
        let grant = sqlx::query(
            "SELECT a.id, a.workspace_id FROM agents a
             JOIN refresh_tokens t ON t.agent_id = a.id
             WHERE t.token_hash = $1 AND a.client_id = $2 AND a.grant_until > $3",
        )
        .bind(&hash)
        .bind(client)
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::Unauthenticated)?;
        let id: String = grant.try_get("id").db()?;
        let workspace: String = grant.try_get("workspace_id").db()?;

        self.lock_workspace(&workspace).await?;

        let result = sqlx::query(
            "UPDATE refresh_tokens SET rotated_at = $1
             WHERE token_hash = $2 AND rotated_at IS NULL",
        )
        .bind(now())
        .bind(hash)
        .execute(&mut *self.tx)
        .await
        .db()?;

        if result.rows_affected() != 1 {
            self.expire_connection(&id).await?;

            return Ok(None);
        }

        sqlx::query("UPDATE agents SET token_hash = $1, expires_at = $2 WHERE id = $3")
            .bind(digest(access))
            .bind(expiry)
            .bind(id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(Some(
            self.authenticate_connection(access).await?,
        ))
    }
}
