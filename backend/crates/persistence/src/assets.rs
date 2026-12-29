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
        sqlx::query_scalar(
            "SELECT id FROM items WHERE asset_id = $1
             UNION
             SELECT document_id FROM document_assets WHERE asset_id = $1",
        )
        .bind(id)
        .fetch_all(&mut *self.tx)
        .await
        .db()
    }

    pub async fn document_media(&mut self, id: &str) -> Result<Vec<(String, String)>> {
        sqlx::query_as(
            "SELECT a.id, a.media_type FROM document_assets d JOIN assets a ON a.id = d.asset_id
             WHERE d.document_id = $1 AND (a.media_type LIKE 'video/%'
             OR a.media_type LIKE 'audio/%' OR a.media_type LIKE 'image/%')
             ORDER BY a.created_at, a.id",
        )
        .bind(id)
        .fetch_all(&mut *self.tx)
        .await
        .db()
    }

    pub async fn index_document_assets(
        &mut self,
        document: &Item,
        user: &str,
        assets: &std::collections::BTreeSet<String>,
    ) -> Result<()> {
        let existing: std::collections::BTreeSet<String> = sqlx::query_scalar(
            "SELECT asset_id FROM document_assets WHERE document_id = $1",
        )
        .bind(&document.id)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .into_iter()
        .collect();

        for id in assets.difference(&existing) {
            let asset = self.asset(id).await?;

            if asset.workspace_id != document.workspace_id {
                return Err(Error::NotFound);
            }

            if asset.uploader != user {
                let mut visible = false;

                for item_id in self.asset_items(id).await? {
                    if self
                        .visible_item(
                            &document.workspace_id,
                            user,
                            &item_id,
                        )
                        .await
                        .is_ok()
                    {
                        visible = true;
                        break;
                    }
                }

                if !visible {
                    return Err(Error::NotFound);
                }
            }

            sqlx::query(
                "INSERT INTO document_assets (document_id, asset_id) VALUES ($1, $2)
                 ON CONFLICT DO NOTHING",
            )
            .bind(&document.id)
            .bind(id)
            .execute(&mut *self.tx)
            .await
            .db()?;
        }

        for id in existing.difference(assets) {
            sqlx::query(
                "DELETE FROM document_assets WHERE document_id = $1 AND asset_id = $2",
            )
            .bind(&document.id)
            .bind(id)
            .execute(&mut *self.tx)
            .await
            .db()?;
        }

        Ok(())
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
             AND NOT EXISTS (SELECT 1 FROM items WHERE asset_id = $1)
             AND NOT EXISTS (SELECT 1 FROM document_assets WHERE asset_id = $1)",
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
