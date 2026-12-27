use std::collections::{BTreeMap, BTreeSet, HashSet};

use mind_collaboration::{
    apply_text, document_assets, document_links, from_markdown, initial_text, layout,
};
use mind_domain::{
    Actor, Board, CollectionPreview, Content, ContentPatch, Error, Item, Layout, Result,
    Revision, Search, now,
};
use mind_persistence::Store;

use crate::{
    App, Event,
    access::{access, authorize},
};

pub(crate) async fn project(
    store: &mut Store,
    actor: &Actor,
    mut board: Item,
    can_edit: bool,
) -> Result<Board> {
    if !board.is_board() {
        return Err(Error::Invalid(
            "Expected a board",
        ));
    }

    store.load_state(&mut board).await?;

    let user = &actor.user().id;
    let mut layout = layout(&board.state)?;
    board.content.notes.clear();
    let items = store.visible_children(&board, user).await?;
    let allowed: HashSet<_> = items.iter().map(|item| &item.id).collect();

    layout.retain(|placement| allowed.contains(&placement.item_id));

    let mut parent = board.parent.clone();
    let mut ancestors = Vec::new();

    while !parent.is_empty() {
        let mut ancestor = store
            .visible_item(
                &board.workspace_id,
                user,
                &parent,
            )
            .await?;

        ancestor.content.notes.clear();
        parent.clone_from(&ancestor.parent);
        ancestors.push(ancestor);
    }

    ancestors.reverse();

    Ok(Board {
        board,
        items,
        layout,
        ancestors,
        can_edit,
    })
}

pub(crate) fn advance(item: &mut Item) {
    item.note_count = item.content.notes.len() as u32;
    item.open_actions = item.content.open_actions();
    item.version += 1;
    item.updated_at = now();
}

fn check_version(item: &Item, version: u32) -> Result<()> {
    if item.version != version {
        return Err(Error::Conflict(
            "Another editor changed this item",
        ));
    }

    Ok(())
}

fn collect_targets(item: &Item, ids: &mut BTreeSet<String>) -> Result<Option<Layout>> {
    if item.is_board() {
        let board = layout(&item.state)?;

        ids.extend(
            board
                .placements
                .values()
                .map(|p| p.item_id.clone()),
        );

        return Ok(Some(board));
    }

    if item.kind == "collection" {
        ids.extend(crate::collections::picked(
            item,
        )?);
    }

    Ok(None)
}

pub(crate) async fn update_links(
    store: &mut Store,
    item: &Item,
    actor: &Actor,
) -> Result<()> {
    update_links_at(store, item, actor, "").await
}

pub(crate) async fn update_links_at(
    store: &mut Store,
    item: &Item,
    actor: &Actor,
    prefix: &str,
) -> Result<()> {
    let links = match item.kind.as_str() {
        "board" => [
            "sections_id",
            "legend_id",
            "start_frame_id",
            "mobile_focus_id",
        ]
        .iter()
        .filter_map(|key| item.content.properties.get(*key))
        .filter(|id| !id.is_empty())
        .cloned()
        .collect(),
        "document" => document_links(&item.state)?,
        "image" | "bookmark" => item
            .content
            .destination(&item.kind)
            .map(str::to_owned)
            .into_iter()
            .collect(),
        "tabs" | "list" | "columns" => item
            .content
            .all_rows()
            .filter_map(|row| row.target().map(str::to_owned))
            .collect(),
        _ => return Ok(()),
    };

    store
        .index_item_links_at(
            item,
            &actor.user().id,
            &links,
            prefix,
        )
        .await?;

    if item.kind == "document" {
        let assets = document_assets(&item.state)?;

        store
            .index_document_assets(
                item,
                &actor.user().id,
                &assets,
            )
            .await?;
    }

    Ok(())
}

impl App {
    pub(crate) async fn finish(&self, store: Store, item: &Item) -> Result<()> {
        store.commit().await?;

        self.emit(Event::Changed {
            workspace: item.workspace_id.clone(),
            item: item.id.clone(),
        });

        Ok(())
    }

    pub async fn get_board(&self, actor: &Actor, id: &str) -> Result<Board> {
        let mut store = self.db.begin().await?;

        Self::load_board(&mut store, actor, id).await
    }

    pub async fn canvas(
        &self,
        actor: &Actor,
        id: &str,
    ) -> Result<(
        Board,
        BTreeMap<String, CollectionPreview>,
    )> {
        let mut store = self.db.begin().await?;
        let board = Self::load_board(&mut store, actor, id).await?;
        let previews = if board
            .items
            .iter()
            .any(|item| item.kind == "collection")
        {
            store
                .collection_previews(&board.board, &actor.user().id)
                .await?
        } else {
            BTreeMap::new()
        };

        Ok((board, previews))
    }

    async fn load_board(store: &mut Store, actor: &Actor, id: &str) -> Result<Board> {
        let (workspace, board) = access(
            store,
            actor,
            id,
            "knowledge:read",
        )
        .await?;

        let can_edit = workspace.role.can_edit()
            && match actor {
                Actor::Human(_) => true,
                Actor::Mcp(connection) => connection
                    .scopes
                    .iter()
                    .any(|scope| scope == "knowledge:write"),
            };

        project(store, actor, board, can_edit).await
    }

    pub async fn inspect(&self, actor: &Actor, id: &str) -> Result<(Item, Vec<Item>)> {
        let mut store = self.db.begin().await?;
        let (_, mut item) = access(
            &mut store,
            actor,
            id,
            "knowledge:read",
        )
        .await?;

        if !item.is_board() && item.kind != "collection" {
            store.load_state(&mut item).await?;
        }

        if matches!(
            item.kind.as_str(),
            "board" | "document" | "tabs" | "list" | "columns" | "image" | "bookmark"
        ) {
            item.references = store
                .references(&item, &actor.user().id)
                .await?;
        }

        let links = store.backlinks(&item, &actor.user().id).await?;

        Ok((item, links))
    }

    pub async fn search(
        &self,
        actor: &Actor,
        workspace: &str,
        query: &Search,
    ) -> Result<Vec<Item>> {
        if query.query.len() > 1024 || query.tag.len() > 80 {
            return Err(Error::Invalid(
                "Search term is too long",
            ));
        }

        if query.offset > 10_000 {
            return Err(Error::Invalid(
                "Search offset is too large",
            ));
        }

        let mut store = self.db.begin().await?;

        authorize(
            &mut store,
            actor,
            workspace,
            "knowledge:read",
        )
        .await?;

        store
            .search(
                workspace,
                &actor.user().id,
                query,
            )
            .await
    }

    pub async fn update(
        &self,
        actor: &Actor,
        id: &str,
        version: u32,
        next: Content,
    ) -> Result<Item> {
        self.patch(
            actor,
            id,
            version,
            next.into(),
            None,
        )
        .await
    }

    pub async fn patch(
        &self,
        actor: &Actor,
        id: &str,
        version: u32,
        patch: ContentPatch,
        markdown: Option<&str>,
    ) -> Result<Item> {
        let mut store = self.db.begin().await?;
        let (_, item) = access(
            &mut store,
            actor,
            id,
            "knowledge:write",
        )
        .await?;
        let item = Self::patch_item(
            &mut store, actor, item, version, patch, markdown,
        )
        .await?;
        self.finish(store, &item).await?;

        Ok(item)
    }

    pub async fn board_tree(
        &self,
        actor: &Actor,
        id: &str,
        include_items: bool,
        offset: u32,
    ) -> Result<Vec<mind_domain::TreeEntry>> {
        let mut store = self.db.begin().await?;
        let (_, board) = access(
            &mut store,
            actor,
            id,
            "knowledge:read",
        )
        .await?;

        if !board.is_board() {
            return Err(Error::Invalid(
                "Expected a board",
            ));
        }

        store
            .board_tree(
                &board,
                &actor.user().id,
                include_items,
                offset,
            )
            .await
    }

    pub async fn patch_many(
        &self,
        actor: &Actor,
        updates: Vec<mind_domain::ItemUpdate>,
    ) -> Result<Vec<Item>> {
        if !(1..=100).contains(&updates.len()) {
            return Err(Error::Invalid(
                "Choose 1 to 100 items",
            ));
        }

        let mut store = self.db.begin().await?;
        let workspace = store.workspace_of(&updates[0].id).await?;
        store.lock_workspace(&workspace).await?;
        authorize(
            &mut store,
            actor,
            &workspace,
            "knowledge:write",
        )
        .await?;

        let mut seen = HashSet::new();
        let mut items = Vec::with_capacity(updates.len());

        for update in updates {
            if !seen.insert(update.id.clone()) {
                return Err(Error::Invalid(
                    "Each item may be updated only once",
                ));
            }

            let item = store
                .visible_item(
                    &workspace,
                    &actor.user().id,
                    &update.id,
                )
                .await?;
            items.push(
                Self::patch_item(
                    &mut store,
                    actor,
                    item,
                    update.version,
                    update.content,
                    update.markdown.as_deref(),
                )
                .await?,
            );
        }

        store.commit().await?;

        for item in &items {
            self.emit(Event::Changed {
                workspace: workspace.clone(),
                item: item.id.clone(),
            });
        }

        Ok(items)
    }

    async fn patch_item(
        store: &mut Store,
        actor: &Actor,
        mut item: Item,
        version: u32,
        mut patch: ContentPatch,
        markdown: Option<&str>,
    ) -> Result<Item> {
        if markdown.is_none() && patch == ContentPatch::default() {
            return Err(Error::Invalid(
                "Supply content or Markdown",
            ));
        }

        check_version(&item, version)?;
        store.load_state(&mut item).await?;

        let text_changed = patch
            .text
            .as_ref()
            .is_some_and(|text| text != &item.content.text);

        if let Some(source) = markdown {
            if item.kind != "document" || patch.text.is_some() {
                return Err(Error::Invalid(
                    "Supply Markdown only for documents and omit text",
                ));
            }

            let (state, text) = from_markdown(source)?;
            item.state = state;
            patch.text = Some(text);
        }

        let mut next = patch.merge(item.content.clone());
        next.prepare_notes(Some(&item.content))?;

        let destination_changed = next.destination(&item.kind)
            != item.content.destination(&item.kind)
            || next.properties.get("board_id") != item.content.properties.get("board_id");

        if item.master.is_some() {
            item.content.notes.clone_from(&next.notes);
            item.content.color.clone_from(&next.color);
            item.content
                .composition
                .clone_from(&next.composition);

            if item.content != next {
                return Err(Error::Invalid(
                    "A snapshot accepts only composition, color and notes",
                ));
            }
        } else {
            item.content = next;
        }

        item.content.validate(&item.kind)?;

        if markdown.is_some()
            || (text_changed
                && matches!(
                    item.kind.as_str(),
                    "note" | "document" | "text" | "record" | "checklist"
                ))
        {
            if markdown.is_none() {
                item.state = initial_text(&item.kind, &item.content.text)?;
            }

            item.epoch += 1;
            update_links(store, &item, actor).await?;
        } else if destination_changed
            || matches!(
                item.kind.as_str(),
                "board" | "tabs" | "list" | "columns"
            )
        {
            update_links(store, &item, actor).await?;
        }

        advance(&mut item);

        store.update_item(&item, actor, "edit").await?;

        Ok(item)
    }

    pub async fn edit_text(
        &self,
        actor: &Actor,
        id: &str,
        epoch: u32,
        update: &[u8],
    ) -> Result<Item> {
        let mut store = self.db.begin().await?;
        let (_, mut item) = access(
            &mut store,
            actor,
            id,
            "knowledge:write",
        )
        .await?;

        if item.epoch != epoch {
            return Err(Error::Conflict(
                "This document was restored or replaced",
            ));
        }

        store.load_state(&mut item).await?;

        let (state, text) = apply_text(
            &item.kind,
            &item.state,
            update,
        )?;

        if state == item.state {
            return Ok(item);
        }

        item.state = state;
        item.content.edit_text(text);
        item.content.validate(&item.kind)?;
        advance(&mut item);

        update_links(&mut store, &item, actor).await?;
        store.update_item(&item, actor, "text").await?;
        self.finish(store, &item).await?;

        Ok(item)
    }

    pub async fn history(&self, actor: &Actor, id: &str) -> Result<Vec<Revision>> {
        let mut store = self.db.begin().await?;

        access(
            &mut store,
            actor,
            id,
            "knowledge:read",
        )
        .await?;

        store.history(id).await
    }

    pub async fn restore(
        &self,
        actor: &Actor,
        id: &str,
        revision: &str,
        version: u32,
    ) -> Result<()> {
        let mut store = self.db.begin().await?;
        let (_, mut item) = access(
            &mut store,
            actor,
            id,
            "knowledge:write",
        )
        .await?;

        check_version(&item, version)?;

        // A restore may remove current placements as well as reintroduce old ones.
        let mut targets = BTreeSet::new();

        if item.is_board() || item.kind == "collection" {
            store.load_state(&mut item).await?;
            collect_targets(&item, &mut targets)?;
        }

        let migrated = store.restore_state(&mut item, revision).await?;

        if migrated
            && matches!(
                item.kind.as_str(),
                "note" | "document" | "text" | "record" | "checklist"
            )
        {
            item.state = initial_text(&item.kind, &item.content.text)?;
        }

        update_links(&mut store, &item, actor).await?;

        let restored = collect_targets(&item, &mut targets)?;

        store
            .visible_kinds(
                &item.workspace_id,
                &actor.user().id,
                &targets,
            )
            .await?;

        if let Some(previous) = restored {
            store.index_layout(id, &previous).await?;
        }

        item.epoch += 1;
        advance(&mut item);

        store
            .update_item(&item, actor, "restore")
            .await?;

        self.finish(store, &item).await
    }

    pub async fn migrate_diffs(&self) -> Result<usize> {
        let mut store = self.db.begin().await?;
        let mut items = store.legacy_diff_items().await?;

        if items.is_empty() {
            return Ok(0);
        }

        for item in &mut items {
            if matches!(
                item.kind.as_str(),
                "note" | "document" | "text" | "record" | "checklist"
            ) {
                item.state = initial_text(&item.kind, &item.content.text)?;
                item.epoch += 1;
            }

            store.persist_migrated_diff(item).await?;
        }

        let count = items.len();
        store.commit().await?;

        Ok(count)
    }
}
