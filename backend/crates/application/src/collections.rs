use std::collections::BTreeSet;

use mind_domain::{Actor, Error, Item, Result};
use mind_persistence::Store;

use crate::{App, access::access, boards::advance};

async fn picked(store: &mut Store, item: &mut Item) -> Result<BTreeSet<String>> {
    if item.kind != "collection" {
        return Err(Error::Invalid(
            "Expected a collection",
        ));
    }

    store.load_state(item).await?;

    if item.state.is_empty() {
        return Ok(BTreeSet::new());
    }

    serde_json::from_slice(&item.state).map_err(Error::internal)
}

impl App {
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
        let selected = picked(&mut store, &mut item).await?;
        let contents = store
            .collection_items(
                &item,
                &actor.user().id,
                &selected,
            )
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
        if !(1..=100).contains(&(add.len() + remove.len())) {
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
        let mut selected = picked(&mut store, &mut item).await?;

        for entry in add.iter().chain(remove) {
            let child = store
                .visible_item(
                    &item.workspace_id,
                    &actor.user().id,
                    entry,
                )
                .await?;

            if child.kind == "collection" {
                return Err(Error::Invalid(
                    "Select a card or document",
                ));
            }
        }

        selected.extend(add.iter().cloned());

        for entry in remove {
            selected.remove(entry);
        }

        item.state = serde_json::to_vec(&selected).map_err(Error::internal)?;
        advance(&mut item);
        store
            .update_item(&item, actor, "collection")
            .await?;

        self.finish(store, &item).await
    }
}
