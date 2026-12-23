use std::collections::{BTreeMap, HashSet};

use mind_collaboration::{from_markdown, initial_text, layout, save_layout};
use mind_domain::{
    Actor, Changes, Error, Item, KINDS, Layout, NewItem, Result, check_id, now,
};
use mind_persistence::Store;

use crate::{
    App,
    access::access,
    boards::{advance, update_links},
};

async fn create(
    store: &mut Store,
    actor: &Actor,
    board: &Item,
    mut new: NewItem,
) -> Result<Item> {
    check_id(&new.id)?;

    if !KINDS.contains(&new.kind.as_str()) {
        return Err(Error::Invalid(
            "Unsupported item type",
        ));
    }

    let mut parent = board.id.clone();

    if new.kind == "derivative" {
        let master = new.master.as_ref().ok_or(Error::Invalid(
            "Choose a master card",
        ))?;
        let source = store
            .visible_item(
                &board.workspace_id,
                &actor.user().id,
                &master.id,
            )
            .await?;

        if !matches!(
            source.kind.as_str(),
            "record" | "note"
        ) {
            return Err(Error::Invalid(
                "Choose a card or note as the master",
            ));
        }

        if source.version != master.version {
            return Err(Error::Conflict(
                "The master card changed",
            ));
        }

        let notes = std::mem::take(&mut new.content.notes);
        let color = std::mem::take(&mut new.content.color);
        let composition = std::mem::take(&mut new.content.composition);

        if new.content != Default::default() {
            return Err(Error::Invalid(
                "A snapshot accepts only composition, color and notes",
            ));
        }

        // The visibility tree follows the master, even when this copy is
        // placed elsewhere. Values always come from the locked source row.
        parent = source.id;
        new.content = source.content;
        // Discussions stay on the original. A snapshot has its own notes.
        new.content.notes = notes;

        if !color.is_empty() {
            new.content.color = color;
        }

        if !composition.is_empty() {
            new.content.composition = composition;
        }
    } else if new.master.is_some() {
        return Err(Error::Invalid(
            "Only a derivative can have a master",
        ));
    }

    new.content.validate(&new.kind)?;

    if matches!(
        new.kind.as_str(),
        "image" | "file"
    ) {
        let asset = store.asset(&new.asset_id).await?;

        if asset.uploader != actor.user().id || asset.workspace_id != board.workspace_id {
            return Err(Error::Forbidden);
        }

        if new.kind == "image" && !asset.media_type.starts_with("image/") {
            return Err(Error::Invalid(
                "Expected an image",
            ));
        }
    } else if !new.asset_id.is_empty() {
        return Err(Error::Invalid(
            "Unexpected file reference",
        ));
    }

    let state = match new.kind.as_str() {
        "document"
            if let Some(markdown) = &new.markdown
                && new.content.text.is_empty() =>
        {
            let (state, text) = from_markdown(markdown)?;
            new.content.text = text;
            new.content.validate(&new.kind)?;

            state
        }
        _ if new.markdown.is_some() => {
            return Err(Error::Invalid(
                "Supply Markdown only for documents and omit text",
            ));
        }
        "note" | "document" | "text" | "record" | "checklist" => {
            initial_text(&new.kind, &new.content.text)?
        }
        _ => Vec::new(),
    };

    new.content.prepare_notes(None)?;

    let mut item = Item {
        note_count: new.content.notes.len() as u32,
        open_actions: new.content.open_actions(),
        has_diff: new.content.diff.is_some(),
        id: new.id,
        kind: new.kind,
        parent,
        master: new.master,
        workspace_id: board.workspace_id.clone(),
        content: new.content,
        author: actor.user().id.clone(),
        asset_id: new.asset_id,
        visibility: "workspace".into(),
        readers: Vec::new(),
        version: 1,
        epoch: 1,
        updated_at: now(),
        references: Vec::new(),
        state,
    };

    if !new.collection_item_ids.is_empty() {
        crate::collections::update_picks(
            store,
            actor,
            &mut item,
            &new.collection_item_ids,
            &[],
        )
        .await?;
    }

    store.insert_item(&item, actor).await?;

    Ok(item)
}

fn verify_group(
    layout: &Layout,
    id: &str,
    visible: &BTreeMap<String, String>,
) -> Result<()> {
    let mut group = layout.placements[id].group_id.as_str();
    let mut visited = HashSet::from([id]);

    while !group.is_empty() {
        let parent = layout
            .placements
            .get(group)
            .ok_or(Error::NotFound)?;

        if !visited.insert(group) || !visible.contains_key(&parent.item_id) {
            return Err(Error::Invalid(
                "Invalid group hierarchy",
            ));
        }

        group = &parent.group_id;
    }

    Ok(())
}

fn apply_edges(
    previous: &Layout,
    layout: &mut Layout,
    changes: &Changes,
    allowed: &BTreeMap<String, String>,
) -> Result<()> {
    let visible = |board: &Layout, id: &str| {
        board
            .placements
            .get(id)
            .is_some_and(|p| allowed.contains_key(&p.item_id))
    };

    for id in changes
        .disconnect
        .iter()
        .chain(changes.connect.iter().map(|edge| &edge.id))
    {
        if let Some(edge) = previous.connections.get(id)
            && (!visible(previous, &edge.source) || !visible(previous, &edge.target))
        {
            return Err(Error::NotFound);
        }
    }

    for id in &changes.disconnect {
        layout.connections.remove(id);
    }

    for edge in &changes.connect {
        check_id(&edge.id)?;

        if edge.source == edge.target
            || !visible(layout, &edge.source)
            || !visible(layout, &edge.target)
            || edge.label.len() > 512
            || [edge.source_offset, edge.target_offset]
                .into_iter()
                .flatten()
                .any(|offset| !(0.0..=1.0).contains(&offset))
        {
            return Err(Error::Invalid(
                "Invalid connection",
            ));
        }

        layout
            .connections
            .insert(edge.id.clone(), edge.clone());
    }

    Ok(())
}

impl App {
    pub async fn apply(&self, actor: &Actor, mut changes: Changes) -> Result<u32> {
        check_id(&changes.operation_id)?;

        let size = changes.create.len()
            + changes.place.len()
            + changes.remove.len()
            + changes.connect.len()
            + changes.disconnect.len();

        if !(1..=2000).contains(&size) {
            return Err(Error::Invalid(
                "Invalid batch size",
            ));
        }

        let mut store = self.db.begin().await?;
        let (_, mut board) = access(
            &mut store,
            actor,
            &changes.board_id,
            "knowledge:write",
        )
        .await?;

        if !board.is_board() {
            return Err(Error::Invalid(
                "Expected a board",
            ));
        }

        let user = &actor.user().id;

        if let Some(version) = store
            .operation(
                &board.id,
                user,
                &changes.operation_id,
            )
            .await?
        {
            return Ok(version);
        }

        if !changes.create.is_empty()
            && let Some(limit) = store
                .workspace_quotas(&board.workspace_id)
                .await?
                .item_limit
        {
            let existing = store
                .workspace_item_count(&board.workspace_id)
                .await?;

            if existing.saturating_add(changes.create.len() as u32) > limit {
                return Err(Error::Invalid(
                    "Workspace item limit reached",
                ));
            }
        }

        store.load_state(&mut board).await?;

        let mut next = layout(&board.state)?;
        let previous = next.clone();
        let mut allowed: BTreeMap<_, _> = store
            .visible_children(&board, user)
            .await?
            .into_iter()
            .map(|item| (item.id, item.kind))
            .collect();

        let mut linked = Vec::new();

        for item in changes.create.drain(..) {
            if !changes
                .place
                .iter()
                .any(|place| place.item_id == item.id)
            {
                return Err(Error::Invalid(
                    "Every new item needs a placement",
                ));
            }

            allowed.insert(
                item.id.clone(),
                item.kind.clone(),
            );
            let created = create(
                &mut store, actor, &board, item,
            )
            .await?;

            if created.kind == "document"
                || created.content.all_rows().next().is_some()
                || created
                    .content
                    .destination(&created.kind)
                    .is_some()
                || (created.is_board() && !created.content.properties.is_empty())
            {
                linked.push(created);
            }
        }

        // Resolve links only after every item in the atomic batch exists.
        for item in linked {
            update_links(&mut store, &item, actor).await?;
        }

        let references = changes
            .place
            .iter()
            .map(|place| &place.item_id)
            .filter(|id| !allowed.contains_key(*id))
            .cloned()
            .collect();

        let additional = store
            .visible_kinds(
                &board.workspace_id,
                user,
                &references,
            )
            .await?;
        allowed.extend(additional);

        let mut reindex = !changes.remove.is_empty()
            || !changes.connect.is_empty()
            || !changes.disconnect.is_empty();

        for id in &changes.remove {
            if let Some(place) = next.placements.get(id)
                && !allowed.contains_key(&place.item_id)
            {
                return Err(Error::NotFound);
            }

            next.placements.remove(id);
        }

        for place in &changes.place {
            place.validate()?;

            let kind = allowed
                .get(&place.item_id)
                .ok_or(Error::NotFound)?;
            let panel = kind == "tab_view";

            if place.auto_height
                && !matches!(
                    kind.as_str(),
                    "record" | "note" | "derivative"
                )
            {
                return Err(Error::Invalid(
                    "Only records, notes and snapshots can fit content",
                ));
            }

            if panel == place.tabs.is_empty() {
                return Err(Error::Invalid(
                    "Only tab views require a tabs array",
                ));
            }

            if place.item_id == board.id {
                return Err(Error::Invalid(
                    "A board cannot contain itself",
                ));
            }

            if let Some(existing) = next.placements.get(&place.id) {
                if existing.item_id != place.item_id {
                    return Err(Error::Conflict(
                        "Placement ID already in use",
                    ));
                }
            } else {
                reindex = true;
            }

            next.placements.insert(
                place.id.clone(),
                place.clone(),
            );
        }

        for place in &changes.place {
            verify_group(&next, &place.id, &allowed)?;
        }

        apply_edges(
            &previous, &mut next, &changes, &allowed,
        )?;
        next.retain(|_| true);
        next.validate_tabs()?;

        board.state = save_layout(&board.state, &next)?;
        advance(&mut board);

        if reindex {
            store.index_layout(&board.id, &next).await?;
        }

        store
            .update_item(&board, actor, "layout")
            .await?;
        store
            .record_operation(
                &board,
                user,
                &changes.operation_id,
            )
            .await?;
        self.finish(store, &board).await?;

        Ok(board.version)
    }
}
