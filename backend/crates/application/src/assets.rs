use mind_domain::{Actor, Asset, Error, Result};

use crate::{App, access::authorize, sharing::share_scope};

impl App {
    pub async fn save_asset(&self, actor: &Actor, asset: &Asset) -> Result<()> {
        let mut store = self.db.begin().await?;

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
