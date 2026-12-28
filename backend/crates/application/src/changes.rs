use std::collections::{BTreeMap, HashSet};

use mind_collaboration::{from_markdown, initial_text, layout, save_layout};
use mind_domain::{
    Actor, Changes, Error, Item, KINDS, Layout, NewItem, Result, check_id_at, now,
};
use mind_persistence::Store;

use crate::{
    App,
    access::access,
    boards::{advance, update_links_at},
};

pub(crate) async fn check_capacity(
    store: &mut Store,
    workspace_id: &str,
    count: usize,
) -> Result<()> {
    if count > 0
        && let Some(limit) = store
            .workspace_quotas(workspace_id)
            .await?
            .item_limit
    {
        let existing = store.workspace_item_count(workspace_id).await?;

        if existing.saturating_add(count as u32) > limit {
            return Err(Error::Invalid(
                "Workspace item limit reached",
            ));
        }
    }

    Ok(())
}

pub(crate) async fn create(
    store: &mut Store,
    actor: &Actor,
    board: &Item,
    mut new: NewItem,
    index: usize,
) -> Result<Item> {
    let prefix = format!("create[{index}]");
    check_id_at(
        &format!("{prefix}.id"),
        &new.id,
    )?;

    if !KINDS.contains(&new.kind.as_str()) {
        return Err(Error::validation(format!(
            "{prefix}.kind: unsupported item kind {:?}",
            new.kind
        )));
    }

    let mut parent = board.id.clone();

    if new.kind == "derivative" {
        let master = new.master.as_ref().ok_or_else(|| {
            Error::validation(format!(
                "{prefix}.master: derivative items require a master card"
            ))
        })?;
        check_id_at(
            &format!("{prefix}.master.id"),
            &master.id,
        )?;
        let source = store
            .visible_item(
                &board.workspace_id,
                &actor.user().id,
                &master.id,
            )
            .await
            .map_err(|err| match err {
                Error::NotFound => Error::validation(format!(
                    "{prefix}.master.id: master item {:?} was not found or is not accessible in this workspace",
                    master.id
                )),
                other => other,
            })?;

        if !matches!(
            source.kind.as_str(),
            "record" | "note"
        ) {
            return Err(Error::validation(format!(
                "{prefix}.master.id: expected a record or note master, got kind {:?}",
                source.kind
            )));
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
            return Err(Error::validation(format!(
                "{prefix}.content: a derivative snapshot accepts only composition, color, and notes"
            )));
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
        return Err(Error::validation(format!(
            "{prefix}.master: only derivative items can specify a master"
        )));
    }

    let content_prefix = format!("{prefix}.content");
    new.content
        .validate_at(&new.kind, &content_prefix)?;

    if matches!(
        new.kind.as_str(),
        "image" | "file"
    ) {
        check_id_at(
            &format!("{prefix}.asset_id"),
            &new.asset_id,
        )?;
        let asset = store.asset(&new.asset_id).await.map_err(|err| match err {
            Error::NotFound => Error::validation(format!(
                "{prefix}.asset_id: asset {:?} was not found (upload it first with create_asset_upload or upload_asset)",
                new.asset_id
            )),
            other => other,
        })?;

        if asset.uploader != actor.user().id || asset.workspace_id != board.workspace_id {
            return Err(Error::Forbidden);
        }

        if new.kind == "file" && asset.media_type.starts_with("video/") {
            new.content.properties.insert(
                "mediaType".into(),
                asset.media_type.clone(),
            );
            new.content
                .validate_at(&new.kind, &content_prefix)?;
        }

        if new.kind == "image" && !asset.media_type.starts_with("image/") {
            return Err(Error::validation(format!(
                "{prefix}.asset_id: expected an image asset, got media type {:?}",
                asset.media_type
            )));
        }
    } else if !new.asset_id.is_empty() {
        return Err(Error::validation(format!(
            "{prefix}.asset_id: asset_id is only allowed on image and file items"
        )));
    }

    let state = match new.kind.as_str() {
        "document"
            if let Some(markdown) = &new.markdown
                && new.content.text.is_empty() =>
        {
            let (state, text) = from_markdown(markdown)?;
            new.content.text = text;
            new.content
                .validate_at(&new.kind, &content_prefix)?;

            state
        }
        _ if new.markdown.is_some() => {
            return Err(Error::validation(format!(
                "{prefix}.markdown: supply markdown only for documents and omit content.text"
            )));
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
    index: usize,
    visible: &BTreeMap<String, String>,
) -> Result<()> {
    let mut group = layout.placements[id].group_id.as_str();
    let mut visited = HashSet::from([id]);

    while !group.is_empty() {
        let parent = layout.placements.get(group).ok_or_else(|| {
            Error::validation(format!(
                "place[{index}].group_id: group placement {group:?} was not found on this board (use a placement ID, not an item ID)"
            ))
        })?;

        if !visited.insert(group) || !visible.contains_key(&parent.item_id) {
            return Err(Error::validation(format!(
                "place[{index}].group_id: invalid or cyclic group hierarchy involving {group:?}"
            )));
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

    for (i, edge) in changes.connect.iter().enumerate() {
        check_id_at(
            &format!("connect[{i}].id"),
            &edge.id,
        )?;

        if edge.source == edge.target {
            return Err(Error::validation(format!(
                "connect[{i}]: source and target cannot be the same placement {:?}",
                edge.source
            )));
        }

        if !visible(layout, &edge.source) {
            return Err(Error::validation(format!(
                "connect[{i}].source: placement {:?} was not found on this board (connect uses placement IDs, not item IDs)",
                edge.source
            )));
        }

        if !visible(layout, &edge.target) {
            return Err(Error::validation(format!(
                "connect[{i}].target: placement {:?} was not found on this board (connect uses placement IDs, not item IDs)",
                edge.target
            )));
        }

        if edge.label.len() > 512 {
            return Err(Error::validation(format!(
                "connect[{i}].label: label exceeds 512 bytes"
            )));
        }

        if let Some(offset) = edge.source_offset
            && !(0.0..=1.0).contains(&offset)
        {
            return Err(Error::validation(format!(
                "connect[{i}].source_offset: expected a value between 0.0 and 1.0, got {offset}"
            )));
        }

        if let Some(offset) = edge.target_offset
            && !(0.0..=1.0).contains(&offset)
        {
            return Err(Error::validation(format!(
                "connect[{i}].target_offset: expected a value between 0.0 and 1.0, got {offset}"
            )));
        }

        layout
            .connections
            .insert(edge.id.clone(), edge.clone());
    }

    Ok(())
}

impl App {
    pub async fn apply(&self, actor: &Actor, changes: Changes) -> Result<u32> {
        self.apply_with_pick(actor, changes, None).await
    }

    pub async fn apply_with_pick(
        &self,
        actor: &Actor,
        mut changes: Changes,
        pick: Option<(String, String, bool)>,
    ) -> Result<u32> {
        check_id_at(
            "operation_id",
            &changes.operation_id,
        )?;
        check_id_at("board_id", &changes.board_id)?;

        let size = changes.create.len()
            + changes.place.len()
            + changes.remove.len()
            + changes.connect.len()
            + changes.disconnect.len();

        if !(1..=2000).contains(&size) {
            return Err(Error::validation(format!(
                "Invalid batch size ({size}): supply between 1 and 2000 total operations"
            )));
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

        check_capacity(
            &mut store,
            &board.workspace_id,
            changes.create.len(),
        )
        .await?;

        store.load_state(&mut board).await?;

        let mut next = layout(&board.state)?;
        let previous = next.clone();
        let mut allowed: BTreeMap<_, _> = store
            .visible_children(&board, actor)
            .await?
            .into_iter()
            .map(|item| (item.id, item.kind))
            .collect();

        let mut linked = Vec::new();

        for (i, item) in changes.create.drain(..).enumerate() {
            if !changes
                .place
                .iter()
                .any(|place| place.item_id == item.id)
            {
                return Err(Error::validation(format!(
                    "create[{i}]: new item {:?} needs a matching entry in place[]",
                    item.id
                )));
            }

            allowed.insert(
                item.id.clone(),
                item.kind.clone(),
            );
            let created = create(
                &mut store, actor, &board, item, i,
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
                linked.push((i, created));
            }
        }

        // Resolve links only after every item in the atomic batch exists.
        for (i, item) in linked {
            update_links_at(
                &mut store,
                &item,
                actor,
                &format!("create[{i}]"),
            )
            .await?;
        }

        let references = changes
            .place
            .iter()
            .map(|place| &place.item_id)
            .filter(|id| !allowed.contains_key(*id))
            .cloned()
            .collect();

        let additional = store
            .find_visible_kinds(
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

        for (i, place) in changes.place.iter().enumerate() {
            let path = format!("place[{i}]");
            place.validate_at(&path)?;

            let kind = allowed.get(&place.item_id).ok_or_else(|| {
                Error::validation(format!(
                    "{path}.item_id: item {:?} was not found or is not accessible in this workspace",
                    place.item_id
                ))
            })?;
            let panel = kind == "tab_view";

            if !place.collection_layout.is_empty()
                && (kind != "collection"
                    || !matches!(
                        place.collection_layout.as_str(),
                        "cloud" | "masonry"
                    ))
            {
                return Err(Error::validation(format!(
                    "{path}.collection_layout: choose cloud or masonry for a collection"
                )));
            }

            if place.auto_height
                && !matches!(
                    kind.as_str(),
                    "record" | "note" | "derivative"
                )
            {
                return Err(Error::validation(format!(
                    "{path}.auto_height: auto_height is only supported on record, note, and derivative items (got kind {kind:?})"
                )));
            }

            if panel == place.tabs.is_empty() {
                return Err(Error::validation(format!(
                    "{path}.tabs: only tab_view placements require a non-empty tabs array (got kind {kind:?})"
                )));
            }

            if place.item_id == board.id {
                return Err(Error::validation(format!(
                    "{path}.item_id: a board cannot contain itself ({:?})",
                    board.id
                )));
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

        for (i, place) in changes.place.iter().enumerate() {
            verify_group(&next, &place.id, i, &allowed)?;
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
        let mut changed = None;

        if let Some((id, child, remove)) = pick {
            let (_, mut collection) = access(
                &mut store,
                actor,
                &id,
                "knowledge:write",
            )
            .await?;

            store.load_state(&mut collection).await?;

            if crate::collections::picked(&collection)?.contains(&child) != remove {
                return Err(Error::Conflict(
                    "Collection membership changed",
                ));
            }

            let ids = [child];
            let (add, drop): (&[String], &[String]) =
                if remove { (&[], &ids) } else { (&ids, &[]) };

            crate::collections::update_picks(
                &mut store,
                actor,
                &mut collection,
                add,
                drop,
            )
            .await?;
            advance(&mut collection);
            store
                .update_item(
                    &collection,
                    actor,
                    "collection",
                )
                .await?;
            changed = Some(crate::Event::Changed {
                workspace: collection.workspace_id,
                item: collection.id,
            });
        }

        self.finish(store, &board).await?;

        if let Some(event) = changed {
            self.emit(event);
        }

        Ok(board.version)
    }
}
