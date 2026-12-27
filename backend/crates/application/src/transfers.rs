use std::collections::BTreeSet;

use mind_collaboration::{layout, save_layout};
use mind_domain::{Actor, Error, Item, Layout, Result, Workspace};
use mind_persistence::Store;

use crate::{App, Event, access::authorize, assets::check_storage_quota, boards::advance};

async fn home(store: &mut Store, space: &Workspace, user: &str) -> Result<Item> {
    let mut item = store
        .visible_item(&space.id, user, &space.home)
        .await?;
    store.load_state(&mut item).await?;

    Ok(item)
}

fn relocate(
    source: &mut Layout,
    target: &mut Layout,
    roots: &BTreeSet<String>,
) -> Result<()> {
    let mut moving = source.clone();
    moving.retain(|place| roots.contains(&place.item_id));

    if moving
        .placements
        .values()
        .map(|place| &place.item_id)
        .collect::<BTreeSet<_>>()
        .len()
        != roots.len()
    {
        return Err(Error::Invalid(
            "Every selected board must be placed on Personal Home",
        ));
    }

    if source.placements.values().any(|place| {
        !place.group_id.is_empty()
            && (moving.placements.contains_key(&place.id)
                || moving.placements.contains_key(&place.group_id))
    }) {
        return Err(Error::Invalid(
            "Ungroup selected folders before moving them",
        ));
    }

    if source.connections.values().any(|edge| {
        moving.placements.contains_key(&edge.source)
            != moving.placements.contains_key(&edge.target)
    }) {
        return Err(Error::Invalid(
            "Disconnect external Home connectors first",
        ));
    }

    source.retain(|place| !roots.contains(&place.item_id));

    if moving
        .connections
        .keys()
        .any(|id| target.connections.contains_key(id))
    {
        return Err(Error::Conflict(
            "Destination connector ID already exists",
        ));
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
    let shift = right.map_or(0., |x| x + 48. - left);

    for (id, mut place) in moving.placements {
        place.x += shift;
        place.validate()?;

        if target.placements.insert(id, place).is_some() {
            return Err(Error::Conflict(
                "Destination placement ID already exists",
            ));
        }
    }

    target.connections.extend(moving.connections);

    Ok(())
}

impl App {
    pub async fn move_boards(
        &self,
        actor: &Actor,
        board_ids: &[String],
        destination: &str,
        dry_run: bool,
    ) -> Result<u32> {
        let roots: BTreeSet<_> = board_ids.iter().cloned().collect();

        if !(1..=100).contains(&roots.len()) || roots.len() != board_ids.len() {
            return Err(Error::Invalid(
                "Select 1 to 100 distinct boards",
            ));
        }

        let user = &actor.user().id;
        let mut store = self.db.begin().await?;
        let personal = store
            .workspaces(user)
            .await?
            .into_iter()
            .find(|space| space.personal)
            .ok_or(Error::NotFound)?;

        if personal.id == destination {
            return Err(Error::Invalid(
                "Choose an organization",
            ));
        }

        let mut ids = [personal.id.as_str(), destination];
        ids.sort();

        for id in ids {
            store.lock_workspace(id).await?;
        }

        authorize(
            &mut store,
            actor,
            &personal.id,
            "knowledge:write",
        )
        .await?;
        let org = authorize(
            &mut store,
            actor,
            destination,
            "knowledge:write",
        )
        .await?;

        if store.has_public_ancestor(&org.home).await? {
            return Err(Error::Invalid(
                "Destination Home publicly shares nested boards",
            ));
        }

        let mut source = home(&mut store, &personal, user).await?;
        let mut target = home(&mut store, &org, user).await?;
        let mut before = layout(&source.state)?;
        let mut after = layout(&target.state)?;
        relocate(
            &mut before,
            &mut after,
            &roots,
        )?;

        let (count, bytes) = store
            .stage_boards(
                &source.id,
                &roots,
                destination,
            )
            .await?;

        if let Some(limit) = store
            .workspace_quotas(destination)
            .await?
            .item_limit
            && store
                .workspace_item_count(destination)
                .await?
                .saturating_add(count)
                > limit
        {
            return Err(Error::Invalid(
                "Workspace item limit reached",
            ));
        }

        if bytes > 0 {
            authorize(
                &mut store,
                actor,
                destination,
                "assets:write",
            )
            .await?;
            check_storage_quota(&mut store, destination, bytes).await?;
        }

        if dry_run {
            return Ok(count);
        }

        store.transfer_staged(&source.id, &org).await?;

        for (board, next) in [(&mut source, before), (&mut target, after)] {
            board.state = save_layout(&board.state, &next)?;
            advance(board);
            store.index_layout(&board.id, &next).await?;
            store
                .update_item(board, actor, "layout")
                .await?;
        }

        store.commit().await?;
        self.emit(Event::AccessChanged);

        for board in [source, target] {
            self.emit(Event::Changed {
                workspace: board.workspace_id,
                item: board.id,
            });
        }

        Ok(count)
    }
}
