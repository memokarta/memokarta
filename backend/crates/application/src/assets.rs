use mind_domain::{Actor, Asset, Error, Result};

use crate::{
    App,
    access::{access, authorize},
    sharing::share_scope,
};

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BlobCleanup {
    NoFile,
    Shared,
    Deleted,
    RemovalFailed,
}

impl App {
    pub async fn delete_unused_item(
        &self,
        actor: &Actor,
        id: &str,
        version: u32,
        asset_id: &str,
    ) -> Result<BlobCleanup> {
        let connection = actor.connection_id().ok_or(Error::Forbidden)?;
        let mut store = self.db.begin().await?;
        let (space, item) = access(
            &mut store,
            actor,
            id,
            "knowledge:write",
        )
        .await?;

        if item.author != actor.user().id
            || !matches!(
                item.kind.as_str(),
                "image" | "file" | "frame" | "text" | "note" | "bookmark"
            )
        {
            return Err(Error::Forbidden);
        }

        if item.version != version || item.asset_id != asset_id {
            return Err(Error::Conflict(
                "Check the current version and file ID",
            ));
        }

        if !asset_id.is_empty() {
            authorize(
                &mut store,
                actor,
                &space.id,
                "assets:write",
            )
            .await?;

            let asset = store.asset(asset_id).await?;

            if asset.uploader != item.author || asset.workspace_id != space.id {
                return Err(Error::Forbidden);
            }
        }

        store
            .delete_unused_item(&item, connection)
            .await?;
        let orphan = !asset_id.is_empty() && store.remove_unused_asset(&item).await?;

        // Never remove bytes before a successful commit. A rollback must
        // leave all previous file references usable.
        self.finish(store, &item).await?;

        if asset_id.is_empty() {
            return Ok(BlobCleanup::NoFile);
        }

        if !orphan {
            return Ok(BlobCleanup::Shared);
        }

        if let Err(error) = self.blobs.remove(asset_id).await {
            tracing::error!(
                ?error,
                asset = asset_id,
                "Failed to remove unused file"
            );

            return Ok(BlobCleanup::RemovalFailed);
        }

        Ok(BlobCleanup::Deleted)
    }

    async fn save_asset(&self, actor: &Actor, asset: &Asset) -> Result<()> {
        let mut store = self.db.begin().await?;

        store
            .lock_workspace(&asset.workspace_id)
            .await?;
        authorize(
            &mut store,
            actor,
            &asset.workspace_id,
            "assets:write",
        )
        .await?;

        if asset.uploader != actor.user().id {
            return Err(Error::Forbidden);
        }

        let limit = store
            .workspace_quotas(&asset.workspace_id)
            .await?
            .storage_bytes
            .unwrap_or(MAX_WORKSPACE_STORAGE);
        let used = store
            .workspace_storage_bytes(&asset.workspace_id)
            .await?;

        if used.saturating_add(asset.size) > limit {
            return Err(Error::Invalid(
                "Workspace storage limit reached",
            ));
        }

        store.save_asset(asset).await?;

        store.commit().await
    }

    pub async fn asset(&self, actor: &Actor, id: &str) -> Result<Asset> {
        let mut store = self.db.begin().await?;
        let asset = store.asset(id).await?;

        authorize(
            &mut store,
            actor,
            &asset.workspace_id,
            "knowledge:read",
        )
        .await?;

        let user_id = &actor.user().id;

        if &asset.uploader == user_id {
            return Ok(asset);
        }

        for item in store.asset_items(id).await? {
            match store
                .visible_item(
                    &asset.workspace_id,
                    user_id,
                    &item,
                )
                .await
            {
                Ok(_) => return Ok(asset),
                Err(Error::NotFound) => continue,
                Err(error) => return Err(error),
            }
        }

        Err(Error::NotFound)
    }

    pub async fn shared_asset(&self, token: &str, id: &str) -> Result<Asset> {
        let mut store = self.db.begin().await?;
        let (_, _, visible) = share_scope(&mut store, token).await?;

        if store
            .asset_items(id)
            .await?
            .iter()
            .any(|item| visible.contains(item))
        {
            return store.asset(id).await;
        }

        Err(Error::NotFound)
    }
}

pub const MAX_UPLOAD: usize = 16 * 1024 * 1024;
pub const MAX_WORKSPACE_STORAGE: i64 = 1024 * 1024 * 1024;

fn media_type(data: &[u8]) -> &'static str {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if data.starts_with(b"\xff\xd8\xff") {
        "image/jpeg"
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else if data.starts_with(b"GIF89a") || data.starts_with(b"GIF87a") {
        "image/gif"
    } else {
        "application/octet-stream"
    }
}

impl App {
    pub async fn upload(
        &self,
        actor: &Actor,
        workspace: &str,
        name: &str,
        data: bytes::Bytes,
    ) -> Result<Asset> {
        if data.is_empty() || data.len() > MAX_UPLOAD {
            return Err(Error::Invalid(
                "Choose a file up to 16 MB",
            ));
        }

        let asset = Asset {
            id: mind_domain::id(),
            workspace_id: workspace.into(),
            uploader: actor.user().id.clone(),
            name: mind_domain::label(name)?,
            media_type: media_type(&data).into(),
            size: data.len() as i64,
        };

        {
            let mut store = self.db.begin().await?;

            authorize(
                &mut store,
                actor,
                workspace,
                "assets:write",
            )
            .await?;

            let limit = store
                .workspace_quotas(workspace)
                .await?
                .storage_bytes
                .unwrap_or(MAX_WORKSPACE_STORAGE);
            let used = store.workspace_storage_bytes(workspace).await?;

            if used.saturating_add(asset.size) > limit {
                return Err(Error::Invalid(
                    "Workspace storage limit reached",
                ));
            }
        }

        self.blobs.put(&asset.id, data).await?;

        if let Err(error) = self.save_asset(actor, &asset).await {
            if let Err(cleanup) = self.blobs.remove(&asset.id).await {
                tracing::error!(?cleanup, asset = %asset.id, "Failed to clean up upload");
            }

            return Err(error);
        }

        Ok(asset)
    }

    pub async fn download(&self, actor: &Actor, id: &str) -> Result<(Asset, bytes::Bytes)> {
        let asset = self.asset(actor, id).await?;

        Ok((
            asset,
            self.blobs.get(id).await?,
        ))
    }

    pub async fn public_download(
        &self,
        token: &str,
        id: &str,
    ) -> Result<(Asset, bytes::Bytes)> {
        let asset = self.shared_asset(token, id).await?;

        Ok((
            asset,
            self.blobs.get(id).await?,
        ))
    }
}
