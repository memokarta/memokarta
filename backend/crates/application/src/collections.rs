use std::collections::BTreeSet;

use mind_domain::{Actor, Content, Error, Item, NewItem, Result};
use mind_persistence::Store;

use crate::{App, access::access, boards::advance};

pub(crate) fn picked(item: &Item) -> Result<BTreeSet<String>> {
    if item.kind != "collection" {
        return Err(Error::Invalid(
            "Expected a collection",
        ));
    }

    if item.state.is_empty() {
        return Ok(BTreeSet::new());
    }

    serde_json::from_slice(&item.state).map_err(Error::internal)
}

pub(crate) async fn update_picks(
    store: &mut Store,
    actor: &Actor,
    item: &mut Item,
    add: &[String],
    remove: &[String],
) -> Result<()> {
    if !(1..=100).contains(&(add.len() + remove.len())) {
        return Err(Error::Invalid(
            "Choose up to 100 items",
        ));
    }

    let mut selected = picked(item)?;

    let targets = add.iter().chain(remove).cloned().collect();
    let kinds = store.linked_kinds(actor, &targets).await?;

    if kinds.len() != targets.len() {
        return Err(Error::Forbidden);
    }

    if kinds.values().any(|kind| kind == "collection") {
        return Err(Error::Invalid(
            "Select a card or document",
        ));
    }

    selected.extend(add.iter().cloned());

    for entry in remove {
        selected.remove(entry);
    }

    item.state = serde_json::to_vec(&selected).map_err(Error::internal)?;

    Ok(())
}

impl App {
    pub async fn media_previews(
        &self,
        visible: &[Item],
    ) -> std::collections::HashMap<String, Vec<u8>> {
        let ids = visible
            .iter()
            .filter(|item| !item.asset_id.is_empty())
            .map(|item| item.asset_id.clone())
            .collect();

        self.blobs.previews(ids).await
    }

    pub async fn collection(
        &self,
        actor: &Actor,
        id: &str,
    ) -> Result<(Vec<Item>, Vec<String>)> {
        let mut store = self.db.begin().await?;
        let (_, mut item) = access(
            &mut store,
            actor,
            id,
            "knowledge:read",
        )
        .await?;

        store.load_state(&mut item).await?;

        let selected = picked(&item)?;
        let contents = store
            .collection_items(&item, actor, &selected)
            .await?;
        let visible = contents
            .iter()
            .filter(|child| selected.contains(&child.id))
            .map(|child| child.id.clone())
            .collect();

        Ok((contents, visible))
    }

    pub async fn edit_collection(
        &self,
        actor: &Actor,
        id: &str,
        add: &[String],
        remove: &[String],
    ) -> Result<()> {
        self.edit_collection_with_media(
            actor,
            id,
            add,
            remove,
            Vec::new(),
        )
        .await
    }

    pub async fn edit_collection_with_media(
        &self,
        actor: &Actor,
        id: &str,
        add: &[String],
        remove: &[String],
        media: Vec<(String, String)>,
    ) -> Result<()> {
        if add.len() + remove.len() + media.len() > 100 {
            return Err(Error::Invalid(
                "Choose up to 100 items",
            ));
        }

        let mut store = self.db.begin().await?;
        let (_, mut item) = access(
            &mut store,
            actor,
            id,
            "knowledge:write",
        )
        .await?;

        if item.kind != "collection" {
            return Err(Error::Invalid(
                "Expected a collection",
            ));
        }

        crate::changes::check_capacity(
            &mut store,
            &item.workspace_id,
            media.len(),
        )
        .await?;
        let mut selected = add.to_vec();

        for (index, (id, asset_id)) in media.into_iter().enumerate() {
            let asset = store.asset(&asset_id).await?;

            if asset.uploader != actor.user().id || asset.workspace_id != item.workspace_id
            {
                return Err(Error::Forbidden);
            }

            let mut content = Content {
                title: asset.name,
                color: "paper".into(),
                ..Default::default()
            };
            let kind = if asset.media_type.starts_with("video/") {
                content.properties.insert(
                    "mediaType".into(),
                    asset.media_type,
                );

                "file"
            } else if asset.media_type.starts_with("image/") {
                "image"
            } else {
                return Err(Error::Invalid(
                    "Expected an image or video",
                ));
            };

            let new = NewItem {
                id,
                asset_id,
                kind: kind.into(),
                content,
                master: None,
                markdown: None,
                collection_item_ids: Vec::new(),
            };
            let created = crate::changes::create(
                &mut store, actor, &item, new, index,
            )
            .await?;

            selected.push(created.id);
        }

        store.load_state(&mut item).await?;
        update_picks(
            &mut store, actor, &mut item, &selected, remove,
        )
        .await?;
        advance(&mut item);
        store
            .update_item(&item, actor, "collection")
            .await?;

        self.finish(store, &item).await
    }
}
