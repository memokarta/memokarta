use mind_domain::{
    DAY, Error, Provider, Result, Session, User, VerifiedIdentity, digest, id, now,
};
use sqlx::{Row, any::AnyRow};

use crate::{DbResult, Store};

pub(crate) fn user(row: &AnyRow) -> Result<User> {
    Ok(User {
        id: row.try_get("user_id").db()?,
        email: row.try_get("email").db()?,
        name: row.try_get("name").db()?,
        operator: row.try_get::<i64, _>("operator").unwrap_or(0) == 1,
    })
}

fn session(row: &AnyRow) -> Result<Session> {
    Ok(Session {
        id: row.try_get("id").db()?,
        user: user(row)?,
        device: row.try_get("device").db()?,
        created_at: row.try_get("created_at").db()?,
    })
}

impl Store {
    pub async fn identity(
        &mut self,
        login: &VerifiedIdentity,
    ) -> Result<Option<(String, User)>> {
        let row = sqlx::query(
            "SELECT i.id, i.user_id, u.email, u.name, u.operator FROM identities i
             JOIN users u ON u.id = i.user_id
             WHERE i.provider = $1 AND i.issuer = $2 AND i.subject = $3",
        )
        .bind(login.provider.key())
        .bind(&login.issuer)
        .bind(&login.subject)
        .fetch_optional(&mut *self.tx)
        .await
        .db()?;

        row.map(|row| {
            Ok((
                row.try_get("id").db()?,
                user(&row)?,
            ))
        })
        .transpose()
    }

    pub async fn create_user(&mut self, user: &User) -> Result<()> {
        sqlx::query(
            "INSERT INTO users (id, name, email, operator, created_at) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(&user.id)
        .bind(&user.name)
        .bind(&user.email)
        .bind(i64::from(user.operator))
        .bind(now())
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn is_operator(&mut self, user_id: &str) -> Result<bool> {
        let flag: i64 = sqlx::query_scalar("SELECT operator FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_one(&mut *self.tx)
            .await
            .db()?;

        Ok(flag == 1)
    }

    pub async fn operator_count(&mut self) -> Result<u32> {
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE operator = 1")
                .fetch_one(&mut *self.tx)
                .await
                .db()?;

        Ok(count as u32)
    }

    pub async fn bootstrap_operators(&mut self, emails: &[String]) -> Result<()> {
        if emails.is_empty() || self.operator_count().await? > 0 {
            return Ok(());
        }

        for address in emails {
            sqlx::query("UPDATE users SET operator = 1 WHERE email = $1")
                .bind(address)
                .execute(&mut *self.tx)
                .await
                .db()?;
        }

        Ok(())
    }

    pub async fn set_operator(
        &mut self,
        user_id: &str,
        operator: bool,
    ) -> Result<mind_domain::AdminUser> {
        let result = sqlx::query("UPDATE users SET operator = $1 WHERE id = $2")
            .bind(i64::from(operator))
            .bind(user_id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        if result.rows_affected() != 1 {
            return Err(Error::NotFound);
        }

        let row = sqlx::query(
            "SELECT u.id, u.name, u.email, u.operator, u.created_at,
                    (SELECT COUNT(*) FROM members m WHERE m.user_id = u.id) AS workspace_count
             FROM users u WHERE u.id = $1",
        )
        .bind(user_id)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        Ok(mind_domain::AdminUser {
            id: row.try_get("id").db()?,
            name: row.try_get("name").db()?,
            email: row.try_get("email").db()?,
            operator: row.try_get::<i64, _>("operator").db()? == 1,
            created_at: row.try_get("created_at").db()?,
            workspace_count: row.try_get::<i64, _>("workspace_count").db()? as u32,
        })
    }

    pub async fn link_identity(
        &mut self,
        user: &User,
        login: &VerifiedIdentity,
    ) -> Result<String> {
        let identity_id = id();

        sqlx::query(
            "INSERT INTO identities
             (id, user_id, provider, issuer, subject, verified_email, linked_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(&identity_id)
        .bind(&user.id)
        .bind(login.provider.key())
        .bind(&login.issuer)
        .bind(&login.subject)
        .bind(&login.email)
        .bind(now())
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(identity_id)
    }

    pub async fn update_verified_email(
        &mut self,
        identity: &str,
        user: &User,
        address: &str,
    ) -> Result<()> {
        sqlx::query(
            "UPDATE identities SET verified_email = $1 WHERE id = $2 AND user_id = $3",
        )
        .bind(address)
        .bind(identity)
        .bind(&user.id)
        .execute(&mut *self.tx)
        .await
        .db()?;

        sqlx::query("UPDATE users SET email = $1 WHERE id = $2")
            .bind(address)
            .bind(&user.id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn create_session(
        &mut self,
        user: &User,
        identity_id: &str,
        token: &str,
        device: &str,
    ) -> Result<()> {
        sqlx::query("DELETE FROM sessions WHERE expires_at <= $1")
            .bind(now())
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query(
            "INSERT INTO sessions
             (id, token_hash, user_id, identity_id, device, created_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(id())
        .bind(digest(token))
        .bind(&user.id)
        .bind(identity_id)
        .bind(device.chars().take(180).collect::<String>())
        .bind(now())
        .bind(now() + 30 * DAY)
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn session(&mut self, token: &str, allow_local: bool) -> Result<Session> {
        let row = sqlx::query(
            "SELECT s.id, s.user_id, u.name, u.email, u.operator, s.device, s.created_at, i.provider
             FROM sessions s JOIN users u ON u.id = s.user_id
             JOIN identities i ON i.id = s.identity_id
             WHERE s.token_hash = $1 AND s.expires_at > $2",
        )
        .bind(digest(token))
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::Unauthenticated)?;

        if !allow_local
            && row.try_get::<String, _>("provider").db()? == Provider::Local.key()
        {
            return Err(Error::Unauthenticated);
        }

        session(&row)
    }

    pub async fn sessions(&mut self, user_id: &str) -> Result<Vec<Session>> {
        sqlx::query(
            "SELECT s.id, s.user_id, u.name, u.email, u.operator, s.device, s.created_at
             FROM sessions s JOIN users u ON u.id = s.user_id
             WHERE s.user_id = $1 AND s.expires_at > $2 ORDER BY s.created_at DESC",
        )
        .bind(user_id)
        .bind(now())
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(session)
        .collect()
    }

    pub async fn revoke_session(&mut self, user_id: &str, session_id: &str) -> Result<()> {
        sqlx::query("DELETE FROM sessions WHERE id = $1 AND user_id = $2")
            .bind(session_id)
            .bind(user_id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn save_challenge(
        &mut self,
        challenge: &mind_domain::LoginChallenge,
    ) -> Result<()> {
        sqlx::query("DELETE FROM login_challenges WHERE expires_at <= $1")
            .bind(now())
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query(
            "INSERT INTO login_challenges
             (state_hash, nonce, verifier, invitation, return_to, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(digest(&challenge.state))
        .bind(&challenge.nonce)
        .bind(&challenge.verifier)
        .bind(&challenge.invitation)
        .bind(&challenge.return_to)
        .bind(now() + 600_000)
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn consume_challenge(
        &mut self,
        state: &str,
    ) -> Result<mind_domain::LoginChallenge> {
        let row = sqlx::query(
            "DELETE FROM login_challenges WHERE state_hash = $1 AND expires_at > $2
             RETURNING nonce, verifier, invitation, return_to",
        )
        .bind(digest(state))
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::Unauthenticated)?;

        Ok(mind_domain::LoginChallenge {
            state: state.into(),
            nonce: row.try_get("nonce").db()?,
            verifier: row.try_get("verifier").db()?,
            invitation: row.try_get("invitation").db()?,
            return_to: row.try_get("return_to").db()?,
        })
    }
}
