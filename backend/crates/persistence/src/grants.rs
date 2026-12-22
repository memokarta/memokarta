use mind_domain::{AgentIdentity, Error, Result, Share, User, digest, id, now};
use sqlx::{Row, any::AnyRow};

use crate::{DbResult, Store, accounts::user, decode, encode, items::nonempty};

fn agent(row: &AnyRow) -> Result<AgentIdentity> {
    Ok(AgentIdentity {
        id: row.try_get("id").db()?,
        user: user(row)?,
        workspace_id: row.try_get("workspace_id").db()?,
        name: row.try_get("agent_name").db()?,
        scopes: decode(&row.try_get::<String, _>("scopes").db()?)?,
        created_at: row.try_get("created_at").db()?,
    })
}

impl Store {
    pub async fn issue_agent(
        &mut self,
        identity: &AgentIdentity,
        token: &str,
        client: &str,
        expiry: i64,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO agents
             (id, workspace_id, user_id, token_hash, client_id, name, scopes, created_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(&identity.id)
        .bind(&identity.workspace_id)
        .bind(&identity.user.id)
        .bind(digest(token))
        .bind(nonempty(client))
        .bind(&identity.name)
        .bind(encode(&identity.scopes)?)
        .bind(identity.created_at)
        .bind(expiry)
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn authenticate_agent(&mut self, token: &str) -> Result<AgentIdentity> {
        let row = sqlx::query(
            "SELECT a.id, a.name AS agent_name, a.workspace_id, a.user_id, a.scopes,
                    a.created_at, u.name, u.email FROM agents a JOIN users u ON u.id = a.user_id
             WHERE token_hash = $1 AND expires_at > $2",
        )
        .bind(digest(token))
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::Unauthenticated)?;

        agent(&row)
    }

    pub async fn agents(
        &mut self,
        user_id: &str,
        workspace: &str,
    ) -> Result<Vec<AgentIdentity>> {
        sqlx::query(
            "SELECT a.id, a.name AS agent_name, a.workspace_id, a.user_id, a.scopes,
                    a.created_at, u.name, u.email FROM agents a JOIN users u ON u.id = a.user_id
             WHERE user_id = $1 AND workspace_id = $2 AND COALESCE(a.grant_until, a.expires_at) > $3 ORDER BY a.created_at",
        )
        .bind(user_id)
        .bind(workspace)
        .bind(now())
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(agent)
        .collect()
    }

    pub async fn revoke_agent(&mut self, user_id: &str, grant: &str) -> Result<()> {
        let workspace: String = sqlx::query_scalar(
            "SELECT workspace_id FROM agents WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(grant)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        self.lock_workspace(&workspace).await?;
        self.expire_agent(grant).await
    }

    // Keep the grant as attribution for completed work. Requests must never
    // become unassigned and visible to another connection on revocation.
    pub(crate) async fn expire_agent(&mut self, grant: &str) -> Result<()> {
        for statement in [
            "UPDATE agents SET expires_at = 0, grant_until = 0 WHERE id = $1",
            "DELETE FROM refresh_tokens WHERE agent_id = $1",
            "DELETE FROM rules WHERE agent_id = $1",
            "UPDATE requests SET status = 'cancelled'
             WHERE agent_id = $1 AND status IN ('pending', 'claimed')",
        ] {
            sqlx::query(statement)
                .bind(grant)
                .execute(&mut *self.tx)
                .await
                .db()?;
        }

        Ok(())
    }

    pub async fn shareable(&mut self, item: &str) -> Result<bool> {
        let restricted = sqlx::query_scalar::<_, i64>(
            "WITH RECURSIVE ancestors(parent, visibility) AS (
                SELECT parent, visibility FROM items WHERE id = $1
                UNION ALL
                SELECT i.parent, i.visibility FROM items i JOIN ancestors a ON i.id = a.parent
             )
             SELECT COUNT(*) FROM ancestors WHERE visibility <> 'workspace'",
        )
        .bind(item)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        Ok(restricted == 0)
    }

    pub async fn create_share(
        &mut self,
        user: &User,
        item_id: &str,
        nested: bool,
        token: &str,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO shares (id, token_hash, item_id, issued_by, nested, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(id())
        .bind(digest(token))
        .bind(item_id)
        .bind(&user.id)
        .bind(i64::from(nested))
        .bind(now())
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn list_shares(&mut self, user: &User, item: &str) -> Result<Vec<Share>> {
        sqlx::query("SELECT id, nested, created_at FROM shares WHERE issued_by = $1 AND item_id = $2")
            .bind(&user.id)
            .bind(item)
            .fetch_all(&mut *self.tx)
            .await
            .db()?
            .iter()
            .map(|row| {
                Ok(Share {
                    id: row.try_get("id").db()?,
                    nested: row.try_get::<i64, _>("nested").db()? == 1,
                    created_at: row.try_get("created_at").db()?,
                })
            })
            .collect()
    }

    pub async fn revoke_share(&mut self, user: &User, share_id: &str) -> Result<()> {
        sqlx::query("DELETE FROM shares WHERE issued_by = $1 AND id = $2")
            .bind(&user.id)
            .bind(share_id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn share_root(&mut self, token: &str) -> Result<(User, String, bool)> {
        let row = sqlx::query(
            "SELECT u.id AS user_id, u.email, u.name, s.item_id, s.nested
             FROM shares s JOIN users u ON u.id = s.issued_by WHERE token_hash = $1",
        )
        .bind(digest(token))
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        Ok((
            user(&row)?,
            row.try_get("item_id").db()?,
            row.try_get::<i64, _>("nested").db()? == 1,
        ))
    }

    // Only owned children reached by an actual placement can enter the share.
    // Backlinks and items placed from other boards never expand its scope.
    pub async fn shared_ids(&mut self, root: &str, nested: bool) -> Result<Vec<String>> {
        sqlx::query_scalar(
            "WITH RECURSIVE shared(id) AS (
                SELECT id FROM items WHERE id = $1
                UNION
                SELECT i.id FROM items i JOIN shared s ON i.parent = s.id
                JOIN placements p ON p.board_id = s.id AND p.item_id = i.id
                WHERE i.visibility = 'workspace' AND (i.kind <> 'board' OR $2 = 1)
             )
             SELECT id FROM shared",
        )
        .bind(root)
        .bind(i64::from(nested))
        .fetch_all(&mut *self.tx)
        .await
        .db()
    }
}
