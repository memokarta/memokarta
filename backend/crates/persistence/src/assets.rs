use mind_domain::{
    Asset, Error, Item, McpConnection, PendingAssetUpload, Result, digest, now,
};
use sqlx::Row;

use crate::{DbResult, Store};

const MAX_PENDING_UPLOADS_PER_AGENT: i64 = 64;

impl Store {
    pub async fn save_asset(&mut self, asset: &Asset) -> Result<()> {
        sqlx::query(
            "INSERT INTO assets (id, workspace_id, uploader, name, media_type, size_bytes, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(&asset.id)
        .bind(&asset.workspace_id)
        .bind(&asset.uploader)
        .bind(&asset.name)
        .bind(&asset.media_type)
        .bind(asset.size)
        .bind(now())
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn asset(&mut self, id: &str) -> Result<Asset> {
        let row = sqlx::query("SELECT * FROM assets WHERE id = $1")
            .bind(id)
            .fetch_one(&mut *self.tx)
            .await
            .db()?;

        Ok(Asset {
            id: row.try_get("id").db()?,
            workspace_id: row.try_get("workspace_id").db()?,
            uploader: row.try_get("uploader").db()?,
            name: row.try_get("name").db()?,
            media_type: row.try_get("media_type").db()?,
            size: row.try_get("size_bytes").db()?,
        })
    }

    pub async fn asset_items(&mut self, id: &str) -> Result<Vec<String>> {
        sqlx::query_scalar("SELECT id FROM items WHERE asset_id = $1")
            .bind(id)
            .fetch_all(&mut *self.tx)
            .await
            .db()
    }

    pub async fn workspace_asset_ids(&mut self, workspace: &str) -> Result<Vec<String>> {
        sqlx::query_scalar("SELECT id FROM assets WHERE workspace_id = $1")
            .bind(workspace)
            .fetch_all(&mut *self.tx)
            .await
            .db()
    }

    pub async fn workspace_storage_bytes(&mut self, workspace: &str) -> Result<i64> {
        sqlx::query_scalar(
            "SELECT CAST(COALESCE(SUM(size_bytes), 0) AS BIGINT) FROM assets WHERE workspace_id = $1",
        )
        .bind(workspace)
        .fetch_one(&mut *self.tx)
        .await
        .db()
    }

    pub async fn remove_unused_asset(&mut self, item: &Item) -> Result<bool> {
        let result = sqlx::query(
            "DELETE FROM assets WHERE id = $1 AND workspace_id = $2 AND uploader = $3
             AND NOT EXISTS (SELECT 1 FROM items WHERE asset_id = $1)",
        )
        .bind(&item.asset_id)
        .bind(&item.workspace_id)
        .bind(&item.author)
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(result.rows_affected() == 1)
    }

    pub async fn save_asset_upload(
        &mut self,
        upload: &PendingAssetUpload,
        agent_id: &str,
        token: &str,
        expires_at: i64,
    ) -> Result<()> {
        sqlx::query("DELETE FROM asset_uploads WHERE expires_at <= $1")
            .bind(now())
            .execute(&mut *self.tx)
            .await
            .db()?;

        let pending: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM asset_uploads WHERE agent_id = $1")
                .bind(agent_id)
                .fetch_one(&mut *self.tx)
                .await
                .db()?;

        if pending >= MAX_PENDING_UPLOADS_PER_AGENT {
            return Err(Error::Conflict(
                "Too many pending uploads",
            ));
        }

        sqlx::query(
            "INSERT INTO asset_uploads
             (token_hash, asset_id, workspace_id, user_id, agent_id, name, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(digest(token))
        .bind(&upload.asset_id)
        .bind(&upload.workspace_id)
        .bind(&upload.user_id)
        .bind(agent_id)
        .bind(&upload.name)
        .bind(expires_at)
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn consume_asset_upload(
        &mut self,
        token: &str,
    ) -> Result<(
        PendingAssetUpload,
        McpConnection,
    )> {
        let row = sqlx::query(
            "DELETE FROM asset_uploads
             WHERE token_hash = $1 AND expires_at > $2
             RETURNING asset_id, workspace_id, user_id, agent_id, name",
        )
        .bind(digest(token))
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::Unauthenticated)?;

        let agent_id: String = row.try_get("agent_id").db()?;
        let connection = self.active_connection(&agent_id).await?;
        let upload = PendingAssetUpload {
            asset_id: row.try_get("asset_id").db()?,
            workspace_id: row.try_get("workspace_id").db()?,
            user_id: row.try_get("user_id").db()?,
            name: row.try_get("name").db()?,
        };

        Ok((upload, connection))
    }
}
