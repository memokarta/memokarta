use mind_domain::{
    Actor, Asset, AssetUpload, Error, PendingAssetUpload, Result, id, label, now, secret,
};
use mind_persistence::Store;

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
        let orphan = !asset_id.is_empty()
            && store
                .remove_unused_asset(
                    asset_id,
                    &item.workspace_id,
                    &item.author,
                )
                .await?;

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

    pub async fn discard_uploads(
        &self,
        actor: &Actor,
        workspace: &str,
        ids: &[String],
    ) -> Result<()> {
        if ids.len() > 100 {
            return Err(Error::Invalid(
                "Choose up to 100 files",
            ));
        }

        let mut store = self.db.begin().await?;

        store.lock_workspace(workspace).await?;
        authorize(
            &mut store,
            actor,
            workspace,
            "assets:write",
        )
        .await?;

        let mut discarded = Vec::new();

        for id in ids {
            if store
                .remove_unused_asset(
                    id,
                    workspace,
                    &actor.user().id,
                )
                .await?
            {
                discarded.push(id);
            }
        }

        store.commit().await?;

        for id in discarded {
            if let Err(error) = self.blobs.remove(id).await {
                tracing::error!(?error, asset = %id, "Failed to clean up upload");
            }
        }

        Ok(())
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

        check_storage_quota(
            &mut store,
            &asset.workspace_id,
            asset.size,
        )
        .await?;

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
pub const UPLOAD_TICKET_MS: i64 = 10 * 60 * 1000;

pub(crate) async fn check_storage_quota(
    store: &mut Store,
    workspace: &str,
    adding: i64,
) -> Result<()> {
    let limit = store
        .workspace_quotas(workspace)
        .await?
        .storage_bytes
        .unwrap_or(MAX_WORKSPACE_STORAGE);
    let used = store.workspace_storage_bytes(workspace).await?;

    if used.saturating_add(adding) > limit {
        return Err(Error::Invalid(
            "Workspace storage limit reached",
        ));
    }

    Ok(())
}

fn media_type(data: &[u8]) -> &'static str {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if data.starts_with(b"\xff\xd8\xff") {
        "image/jpeg"
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else if data.starts_with(b"GIF89a") || data.starts_with(b"GIF87a") {
        "image/gif"
    } else if data.get(4..8) == Some(b"ftyp")
        && matches!(
            data.get(8..12),
            Some(b"isom" | b"iso2" | b"mp41" | b"mp42" | b"avc1" | b"M4V ")
        )
    {
        "video/mp4"
    } else if data.starts_with(&[0x1a, 0x45, 0xdf, 0xa3])
        && data.windows(4).take(125).any(|w| w == b"webm")
    {
        "video/webm"
    } else {
        "application/octet-stream"
    }
}

impl App {
    pub async fn authorize_upload(&self, actor: &Actor, workspace: &str) -> Result<()> {
        let mut store = self.db.begin().await?;

        authorize(
            &mut store,
            actor,
            workspace,
            "assets:write",
        )
        .await?;

        Ok(())
    }

    pub async fn create_asset_upload(
        &self,
        actor: &Actor,
        workspace: &str,
        name: &str,
        size_bytes: Option<u64>,
    ) -> Result<AssetUpload> {
        let Actor::Mcp(connection) = actor else {
            return Err(Error::Forbidden);
        };
        let name = label(name)?;

        if let Some(size) = size_bytes
            && (size == 0 || size > MAX_UPLOAD as u64)
        {
            return Err(Error::Invalid(
                "Choose a file up to 16 MB",
            ));
        }

        let asset_id = id();
        let token = secret();
        let expires_at = now() + UPLOAD_TICKET_MS;
        let pending = PendingAssetUpload {
            asset_id: asset_id.clone(),
            workspace_id: workspace.into(),
            user_id: connection.user.id.clone(),
            name: name.clone(),
        };
        let mut store = self.db.begin().await?;

        authorize(
            &mut store,
            actor,
            workspace,
            "assets:write",
        )
        .await?;
        check_storage_quota(
            &mut store,
            workspace,
            size_bytes.unwrap_or(1) as i64,
        )
        .await?;
        store
            .save_asset_upload(
                &pending,
                &connection.id,
                &token,
                expires_at,
            )
            .await?;
        store.commit().await?;

        Ok(AssetUpload {
            asset_id,
            token,
            name,
            expires_at,
        })
    }

    pub async fn complete_asset_upload(
        &self,
        token: &str,
        data: bytes::Bytes,
    ) -> Result<Asset> {
        if data.is_empty() || data.len() > MAX_UPLOAD {
            return Err(Error::Invalid(
                "Choose a file up to 16 MB",
            ));
        }

        let (pending, actor) = {
            let mut store = self.db.begin().await?;
            let (pending, connection) = store.consume_asset_upload(token).await?;

            if connection.user.id != pending.user_id {
                return Err(Error::Forbidden);
            }

            let actor = Actor::Mcp(connection);

            authorize(
                &mut store,
                &actor,
                &pending.workspace_id,
                "assets:write",
            )
            .await?;
            check_storage_quota(
                &mut store,
                &pending.workspace_id,
                data.len() as i64,
            )
            .await?;
            store.commit().await?;

            (pending, actor)
        };

        let asset = Asset {
            id: pending.asset_id,
            workspace_id: pending.workspace_id,
            uploader: pending.user_id,
            name: pending.name,
            media_type: media_type(&data).into(),
            size: data.len() as i64,
        };

        self.blobs.put(&asset.id, data).await?;

        if let Err(error) = self.save_asset(&actor, &asset).await {
            if let Err(cleanup) = self.blobs.remove(&asset.id).await {
                tracing::error!(?cleanup, asset = %asset.id, "Failed to clean up upload");
            }

            return Err(error);
        }

        Ok(asset)
    }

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
            id: id(),
            workspace_id: workspace.into(),
            uploader: actor.user().id.clone(),
            name: label(name)?,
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
            check_storage_quota(
                &mut store, workspace, asset.size,
            )
            .await?;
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

    pub async fn blob(&self, asset: &Asset) -> Result<bytes::Bytes> {
        self.blobs.get(&asset.id).await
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
