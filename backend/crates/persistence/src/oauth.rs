use mind_domain::{Approval, Authorization, Error, OAuthClient, Result, User, digest, now};
use sqlx::Row;

use crate::{DbResult, Store, accounts::user, decode, encode};

impl Store {
    pub async fn register_client(&mut self, client: &OAuthClient) -> Result<()> {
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
             (code_hash, client_id, user_id, workspace_id, scopes, challenge, redirect_uri, expires_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        )
        .bind(digest(code))
        .bind(&auth.client_id)
        .bind(&user.id)
        .bind(&auth.workspace_id)
        .bind(encode(&auth.scopes)?)
        .bind(&auth.challenge)
        .bind(&auth.redirect_uri)
        .bind(now() + 120_000)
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
             RETURNING user_id, workspace_id, scopes",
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
    pub async fn save_refresh(&mut self, agent: &str, token: &str) -> Result<()> {
        sqlx::query("UPDATE agents SET grant_until = $1 WHERE id = $2")
            .bind(now() + 30 * mind_domain::DAY)
            .bind(agent)
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query("INSERT INTO refresh_tokens (token_hash, agent_id) VALUES ($1,$2)")
            .bind(digest(token))
            .bind(agent)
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
    ) -> Result<Option<mind_domain::AgentIdentity>> {
        let hash = digest(old);
        let id = sqlx::query_scalar::<_, String>(
            "UPDATE refresh_tokens SET rotated_at = $1 WHERE token_hash = $2
             AND rotated_at IS NULL AND agent_id IN
             (SELECT id FROM agents WHERE client_id = $3 AND grant_until > $1)
             RETURNING agent_id",
        )
        .bind(now())
        .bind(&hash)
        .bind(client)
        .fetch_optional(&mut *self.tx)
        .await
        .db()?;

        let Some(id) = id else {
            // A second use of a rotated token revokes the grant that issued it.
            sqlx::query(
                "DELETE FROM agents WHERE client_id = $1 AND id IN (
                    SELECT agent_id FROM refresh_tokens
                    WHERE token_hash = $2 AND rotated_at IS NOT NULL
                 )",
            )
            .bind(client)
            .bind(hash)
            .execute(&mut *self.tx)
            .await
            .db()?;

            return Ok(None);
        };

        sqlx::query("UPDATE agents SET token_hash = $1, expires_at = $2 WHERE id = $3")
            .bind(digest(access))
            .bind(expiry)
            .bind(id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(Some(
            self.authenticate_agent(access).await?,
        ))
    }
}
