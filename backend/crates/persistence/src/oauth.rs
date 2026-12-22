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
