use std::collections::BTreeSet;

use mind_domain::{Actor, Error, Item, Result};
use mind_persistence::Store;

use crate::{App, access::access, boards::advance};

fn picked(item: &Item) -> Result<BTreeSet<String>> {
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

    Ok(())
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

        store.load_state(&mut item).await?;

        let selected = picked(&item)?;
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
        let mut store = self.db.begin().await?;
        let (_, mut item) = access(
            &mut store,
            actor,
            id,
            "knowledge:write",
        )
        .await?;

        store.load_state(&mut item).await?;
        update_picks(
            &mut store, actor, &mut item, add, remove,
        )
        .await?;
        advance(&mut item);
        store
            .update_item(&item, actor, "collection")
            .await?;

        self.finish(store, &item).await
    }
}
