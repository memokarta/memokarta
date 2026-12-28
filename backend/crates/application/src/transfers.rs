use std::collections::{BTreeMap, BTreeSet};

use mind_collaboration::{document_assets, layout, remap_document, save_layout};
use mind_domain::{Actor, Error, Item, Layout, Placement, Result, id};
use mind_persistence::Store;

use crate::{App, Event, access::authorize, assets::check_storage_quota, boards::advance};

fn relocate(
    source: &mut Layout,
    target: &mut Layout,
    roots: &BTreeSet<String>,
) -> Result<()> {
    let mut moving = source.clone();
    moving.retain(|place| roots.contains(&place.item_id));

    // Keep an alias for endpoints that still have connections on the old canvas.
    let mut keep = BTreeSet::new();
    source.connections.retain(|key, edge| {
        if moving.connections.contains_key(key) {
            return false;
        }

        keep.extend([edge.source.clone(), edge.target.clone()]);

        true
    });
    source.retain(|p| !roots.contains(&p.item_id) || keep.contains(&p.id));

    let mut next_x = moving
        .placements
        .values()
        .map(|p| p.x + p.width + 48.)
        .reduce(f64::max)
        .unwrap_or_default();
    let placed: BTreeSet<_> = moving
        .placements
        .values()
        .map(|p| p.item_id.clone())
        .collect();

    for root in roots.difference(&placed) {
        let key = id();
        moving.placements.insert(
            key.clone(),
            Placement {
                id: key,
                item_id: root.clone(),
                x: next_x,
                y: 0.,
                width: 320.,
                height: 148.,
                layer: 0,
                auto_height: false,
                group_id: String::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                tabs: vec![],
            },
        );
        next_x += 368.;
    }

    let right = target
        .placements
        .values()
        .map(|p| p.x + p.width)
        .reduce(f64::max);
    let left = moving
        .placements
        .values()
        .map(|p| p.x)
        .reduce(f64::min)
        .unwrap_or_default();
    let overlaps = moving.placements.values().any(|a| {
        target.placements.values().any(|b| {
            a.x < b.x + b.width
                && b.x < a.x + a.width
                && a.y < b.y + b.height
                && b.y < a.y + a.height
        })
    });
    let mut renamed = BTreeMap::new();

    for (key, mut place) in moving.placements {
        if overlaps {
            place.x += right.map_or(0., |x| x + 48. - left);
        }

        if target.placements.contains_key(&key) {
            place.id = id();
            renamed.insert(key, place.id.clone());
        }

        place.validate()?;
        target
            .placements
            .insert(place.id.clone(), place);
    }

    for (_, mut edge) in moving.connections {
        for endpoint in [&mut edge.source, &mut edge.target] {
            if let Some(new) = renamed.get(endpoint) {
                endpoint.clone_from(new);
            }
        }

        if target.connections.contains_key(&edge.id) {
            edge.id = id();
        }

        target.connections.insert(edge.id.clone(), edge);
    }

    Ok(())
}

async fn save_board(
    store: &mut Store,
    actor: &Actor,
    board: &mut Item,
    next: Layout,
) -> Result<()> {
    board.state = save_layout(&board.state, &next)?;
    advance(board);
    store.index_layout(&board.id, &next).await?;

    store.update_item(board, actor, "layout").await
}

impl App {
    pub async fn move_boards(
        &self,
        actor: &Actor,
        board_ids: &[String],
        workspace: Option<&str>,
        board: Option<&str>,
        dry_run: bool,
    ) -> Result<u32> {
        let roots: BTreeSet<_> = board_ids.iter().cloned().collect();

        if roots.is_empty() {
            return Err(Error::Invalid(
                "Select boards to move",
            ));
        }

        let user = &actor.user().id;
        let mut store = self.db.begin().await?;
        let destination = match (workspace, board) {
            (Some(space), None) => space.to_owned(),
            (None, Some(id)) => store.workspace_of(id).await?,
            _ => {
                return Err(Error::Invalid(
                    "Specify a destination board or workspace",
                ));
            }
        };
        let mut spaces = store.board_sources(&roots).await?;
        spaces.insert(destination.clone());

        for space in &spaces {
            store.lock_workspace(space).await?;
            authorize(
                &mut store,
                actor,
                space,
                "knowledge:write",
            )
            .await?;
        }

        let space = store.workspace(user, &destination).await?;
        let mut target = store
            .visible_item(
                &destination,
                user,
                board.unwrap_or(&space.home),
            )
            .await?;

        if !target.is_board() {
            return Err(Error::Invalid(
                "Choose a destination board",
            ));
        }

        if store.has_public_ancestor(&target.id).await? {
            return Err(Error::Invalid(
                "Destination publicly shares nested boards",
            ));
        }

        let plan = store
            .stage_boards(&roots, &spaces, &target, user)
            .await?;

        if plan.incoming > 0
            && let Some(limit) = store
                .workspace_quotas(&destination)
                .await?
                .item_limit
            && store
                .workspace_item_count(&destination)
                .await?
                .saturating_add(plan.incoming)
                > limit
        {
            return Err(Error::Invalid(
                "Workspace item limit reached",
            ));
        }

        if plan.bytes > 0 {
            authorize(
                &mut store,
                actor,
                &destination,
                "assets:write",
            )
            .await?;
            check_storage_quota(
                &mut store,
                &destination,
                plan.bytes,
            )
            .await?;
        }

        store.load_state(&mut target).await?;
        let mut after = layout(&target.state)?;
        let mut changes = Vec::new();

        for (parent, children) in plan.parents {
            if parent == target.id {
                continue;
            }

            let source = store.workspace_of(&parent).await?;
            let mut item = store
                .visible_item(&source, user, &parent)
                .await?;
            store.load_state(&mut item).await?;
            let mut before = layout(&item.state)?;
            relocate(
                &mut before,
                &mut after,
                &children,
            )?;
            changes.push((item, before));
        }

        if changes.is_empty() {
            return Err(Error::Invalid(
                "Boards are already at the destination",
            ));
        }

        if dry_run {
            save_layout(&target.state, &after)?;

            return Ok(plan.total);
        }

        let mut copies = BTreeMap::new();

        for old in plan.shared {
            let mut asset = store.asset(&old).await?;
            asset.id = id();
            asset.uploader.clone_from(user);
            asset.workspace_id.clone_from(&destination);
            store.save_asset(&asset).await?;
            copies.insert(old, asset.id);
        }

        store
            .transfer_staged(&target, &copies, |state| {
                if document_assets(state)?
                    .iter()
                    .any(|asset| copies.contains_key(asset))
                {
                    remap_document(
                        state,
                        &BTreeMap::new(),
                        &copies,
                    )
                } else {
                    Ok(state.to_vec())
                }
            })
            .await?;

        let mut events = Vec::new();

        for (mut item, before) in changes {
            save_board(
                &mut store, actor, &mut item, before,
            )
            .await?;
            events.push(Event::Changed {
                workspace: item.workspace_id,
                item: item.id,
            });
        }

        save_board(
            &mut store,
            actor,
            &mut target,
            after,
        )
        .await?;
        self.finish_with_files(store, &target, &copies)
            .await?;
        self.emit(Event::AccessChanged);

        for event in events {
            self.emit(event);
        }

        Ok(plan.total)
    }
}
