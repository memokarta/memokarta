use std::collections::BTreeMap;

use mind_domain::{Error, Layout, Result};
use serde::{Serialize, de::DeserializeOwned};
use yrs::{Any, Doc, Map, Out, Transact};

use crate::{open, save};

fn entries<T: DeserializeOwned>(doc: &Doc, name: &str) -> Result<BTreeMap<String, T>> {
    let map = doc.get_or_insert_map(name);
    let txn = doc.transact();

    map.iter(&txn)
        .map(|(key, value)| {
            let Out::Any(Any::String(value)) = value else {
                return Err(Error::Invalid(
                    "Invalid board data",
                ));
            };
            let entry = serde_json::from_str(&value).map_err(Error::internal)?;

            Ok((key.to_string(), entry))
        })
        .collect()
}

fn sync<T: Serialize>(doc: &Doc, name: &str, changes: &BTreeMap<String, T>) -> Result<()> {
    let map = doc.get_or_insert_map(name);
    let mut txn = doc.transact_mut();
    let removed: Vec<_> = map
        .keys(&txn)
        .filter(|key| !changes.contains_key(*key))
        .map(str::to_owned)
        .collect();

    for key in removed {
        map.remove(&mut txn, &key);
    }

    for (key, entry) in changes {
        let value = serde_json::to_string(entry).map_err(Error::internal)?;

        if !matches!(map.get(&txn, key), Some(Out::Any(Any::String(s))) if *s == value) {
            map.insert(&mut txn, key.as_str(), value);
        }
    }

    Ok(())
}

pub fn layout(state: &[u8]) -> Result<Layout> {
    let doc = open(state)?;

    Ok(Layout {
        placements: entries(&doc, "placements")?,
        connections: entries(&doc, "connections")?,
    })
}

// Only authorized board commands may change the placement graph. Raw browser
// updates are limited to individual text documents.
pub fn save_layout(state: &[u8], next: &Layout) -> Result<Vec<u8>> {
    let doc = open(state)?;

    sync(
        &doc,
        "placements",
        &next.placements,
    )?;
    sync(
        &doc,
        "connections",
        &next.connections,
    )?;

    save(&doc)
}

#[cfg(test)]
mod tests {
    use mind_domain::Placement;

    use super::*;

    #[test]
    fn placement_state_survives_moves_and_removal() -> Result<()> {
        let mut board = Layout::default();
        let card = Placement {
            id: "p".into(),
            item_id: "i".into(),
            x: 42.0,
            y: 1.0,
            width: 100.0,
            height: 100.0,
            auto_height: false,
            group_id: String::new(),
            collection_layout: String::new(),
            collection_view: None,
            tab_id: String::new(),
            tabs: vec![],
            layer: 0,
        };

        board.placements.insert(card.id.clone(), card);

        let encoded = save_layout(&[], &board)?;
        let mut moved = layout(&encoded)?;

        moved.placements.get_mut("p").unwrap().x += 2.0;

        let encoded = save_layout(&encoded, &moved)?;

        assert_eq!(
            layout(&encoded)?.placements["p"].x,
            44.0
        );

        let empty = save_layout(&encoded, &Layout::default())?;

        assert!(layout(&empty)?.placements.is_empty());

        Ok(())
    }
}
