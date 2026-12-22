use std::collections::HashSet;

use mind_collaboration::{apply_text, document_links, initial_text, layout};
use mind_domain::{Actor, Board, Content, Error, Item, Result, Revision, Search, now};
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
    let items = store.visible_children(&board, user).await?;
    let allowed: HashSet<_> = items.iter().map(|item| &item.id).collect();

    layout.retain(|placement| allowed.contains(&placement.item_id));

    let mut parent = board.parent.clone();
    let mut ancestors = Vec::new();

    while !parent.is_empty() {
        let ancestor = store
            .visible_item(
                &board.workspace_id,
                user,
                &parent,
            )
            .await?;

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

async fn update_links(store: &mut Store, item: &Item, actor: &Actor) -> Result<()> {
    if item.kind == "document" {
        let links = document_links(&item.state)?;

        store
            .index_document_links(item, &actor.user().id, &links)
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
        let (workspace, board) = access(
            &mut store,
            actor,
            id,
            "knowledge:read",
        )
        .await?;

        let can_edit = workspace.role.can_edit()
            && match actor {
                Actor::Human(_) => true,
                Actor::Agent(agent) => agent
                    .scopes
                    .iter()
                    .any(|scope| scope == "knowledge:write"),
            };

        project(
            &mut store, actor, board, can_edit,
        )
        .await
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

        if item.kind == "document" {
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
        next.validate()?;

        let mut store = self.db.begin().await?;
        let (_, mut item) = access(
            &mut store,
            actor,
            id,
            "knowledge:write",
        )
        .await?;

        check_version(&item, version)?;
        store.load_state(&mut item).await?;

        if next.text != item.content.text
            && matches!(
                item.kind.as_str(),
                "note" | "document" | "text" | "record" | "checklist"
            )
        {
            item.state = initial_text(&item.kind, &next.text)?;
            item.epoch += 1;
            update_links(&mut store, &item, actor).await?;
        }

        item.content = next;
        advance(&mut item);

        store.update_item(&item, actor, "edit").await?;
        self.finish(store, &item).await?;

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
        item.content.text = text;
        item.content.validate()?;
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

        if item.is_board() {
            store.load_state(&mut item).await?;

            let current = layout(&item.state)?;
            let visible: HashSet<_> = store
                .visible_children(&item, &actor.user().id)
                .await?
                .into_iter()
                .map(|child| child.id)
                .collect();

            if current
                .placements
                .values()
                .any(|place| !visible.contains(&place.item_id))
            {
                return Err(Error::Forbidden);
            }
        }

        store.restore_state(&mut item, revision).await?;
        update_links(&mut store, &item, actor).await?;

        if item.is_board() {
            let previous = layout(&item.state)?;

            for place in previous.placements.values() {
                store
                    .visible_item(
                        &item.workspace_id,
                        &actor.user().id,
                        &place.item_id,
                    )
                    .await?;
            }

            store.index_layout(id, &previous).await?;
        }

        item.epoch += 1;
        advance(&mut item);

        store
            .update_item(&item, actor, "restore")
            .await?;

        self.finish(store, &item).await
    }
}
