use mind_domain::{Error, McpConnection, Result, SCOPES, Share, User, digest, id, now};
use sqlx::{Row, any::AnyRow};

use crate::{DbResult, Store, accounts::user, decode, encode, items::nonempty};

fn share_row(row: &AnyRow) -> Result<Share> {
    Ok(Share {
        id: row.try_get("id").db()?,
        nested: row.try_get::<i64, _>("nested").db()? == 1,
        created_at: row.try_get("created_at").db()?,
        url: row.try_get("token").db()?,
    })
}

fn connection(row: &AnyRow) -> Result<McpConnection> {
    let mut scopes: Vec<String> = decode(&row.try_get::<String, _>("scopes").db()?)?;

    // Existing tokens can include permissions that are no longer supported.
    scopes.retain(|scope| SCOPES.contains(&scope.as_str()));

    Ok(McpConnection {
        id: row.try_get("id").db()?,
        user: user(row)?,
        account_access: row.try_get::<i64, _>("account_access").db()? == 1,
        workspace_id: row.try_get("workspace_id").db()?,
        name: row.try_get("connection_name").db()?,
        scopes,
        created_at: row.try_get("created_at").db()?,
    })
}

impl Store {
    pub async fn issue_connection(
        &mut self,
        identity: &McpConnection,
        token: &str,
        client: &str,
        expiry: i64,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO agents
             (id, workspace_id, user_id, token_hash, client_id, name, scopes, created_at, expires_at, account_access)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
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
        .bind(i64::from(identity.account_access))
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn active_connection(&mut self, id: &str) -> Result<McpConnection> {
        let row = sqlx::query(
            "SELECT a.id, a.name AS connection_name, a.workspace_id, a.account_access, a.user_id, a.scopes,
                    a.created_at, u.name, u.email FROM agents a JOIN users u ON u.id = a.user_id
             WHERE a.id = $1 AND a.expires_at > $2",
        )
        .bind(id)
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::Unauthenticated)?;

        connection(&row)
    }

    pub async fn authenticate_connection(&mut self, token: &str) -> Result<McpConnection> {
        let row = sqlx::query(
            "SELECT a.id, a.name AS connection_name, a.workspace_id, a.account_access, a.user_id, a.scopes,
                    a.created_at, u.name, u.email FROM agents a JOIN users u ON u.id = a.user_id
             WHERE token_hash = $1 AND expires_at > $2",
        )
        .bind(digest(token))
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::Unauthenticated)?;

        connection(&row)
    }

    pub async fn connections(
        &mut self,
        user_id: &str,
        workspace: &str,
    ) -> Result<Vec<McpConnection>> {
        sqlx::query(
            "SELECT a.id, a.name AS connection_name, a.workspace_id, a.account_access, a.user_id, a.scopes,
                    a.created_at, u.name, u.email FROM agents a JOIN users u ON u.id = a.user_id
             WHERE user_id = $1 AND ($2 = '' OR workspace_id = $2 OR account_access = 1)
               AND COALESCE(a.grant_until, a.expires_at) > $3 ORDER BY a.created_at",
        )
        .bind(user_id)
        .bind(workspace)
        .bind(now())
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(connection)
        .collect()
    }

    pub async fn revoke_connection(&mut self, user_id: &str, grant: &str) -> Result<()> {
        let workspace: String = sqlx::query_scalar(
            "SELECT workspace_id FROM agents WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(grant)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        self.lock_workspace(&workspace).await?;
        self.expire_connection(grant).await
    }

    pub(crate) async fn expire_connection(&mut self, grant: &str) -> Result<()> {
        for statement in [
            "UPDATE agents SET expires_at = 0, grant_until = 0 WHERE id = $1",
            "DELETE FROM refresh_tokens WHERE agent_id = $1",
            "DELETE FROM asset_uploads WHERE agent_id = $1",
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
            "INSERT INTO shares (id, token_hash, token, item_id, issued_by, nested, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(id())
        .bind(digest(token))
        .bind(token)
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
        sqlx::query(
            "SELECT id, nested, created_at, token FROM shares
             WHERE issued_by = $1 AND item_id = $2 ORDER BY created_at",
        )
        .bind(&user.id)
        .bind(item)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(share_row)
        .collect()
    }

    pub async fn list_all_shares(&mut self, item: &str) -> Result<Vec<Share>> {
        sqlx::query(
            "SELECT id, nested, created_at, token FROM shares
             WHERE item_id = $1 ORDER BY created_at",
        )
        .bind(item)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(share_row)
        .collect()
    }

    pub async fn share_target(
        &mut self,
        share_id: &str,
    ) -> Result<Option<(String, String)>> {
        let row = sqlx::query("SELECT item_id, issued_by FROM shares WHERE id = $1")
            .bind(share_id)
            .fetch_optional(&mut *self.tx)
            .await
            .db()?;

        row.map(|row| {
            Ok((
                row.try_get("item_id").db()?,
                row.try_get("issued_by").db()?,
            ))
        })
        .transpose()
    }

    pub async fn revoke_share(&mut self, share_id: &str) -> Result<()> {
        sqlx::query("DELETE FROM shares WHERE id = $1")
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
