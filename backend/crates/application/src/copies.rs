use std::collections::{BTreeMap, BTreeSet};

use mind_collaboration::{document_assets, layout, remap_document, save_layout};
use mind_domain::{Actor, Error, Item, Layout, Placement, Result, id, now};
use mind_persistence::Store;

use crate::{
    App,
    access::authorize,
    assets::check_storage_quota,
    boards::{advance, update_links},
    collections::picked,
};

type IdMap = BTreeMap<String, String>;

fn remap(value: &mut String, ids: &IdMap) {
    if let Some(new) = ids.get(value) {
        value.clone_from(new);
    }
}

fn rewrite(
    item: &mut Item,
    ids: &IdMap,
    assets: &IdMap,
    references: &mut BTreeSet<String>,
) -> Result<()> {
    remap(&mut item.asset_id, assets);

    for key in [
        "board_id",
        "item_id",
        "sections_id",
        "legend_id",
        "start_frame_id",
        "mobile_focus_id",
    ] {
        if let Some(value) = item.content.properties.get_mut(key) {
            remap(value, ids);
        }
    }

    for row in item.content.rows.iter_mut().chain(
        item.content
            .columns
            .iter_mut()
            .flat_map(|column| &mut column.rows),
    ) {
        remap(&mut row.item_id, ids);
        remap(&mut row.board_id, ids);
        remap(&mut row.frame_id, ids);
    }

    if let Some(master) = &mut item.master {
        master.id.clone_from(&item.parent);
        master.version = 1;
    }

    match item.kind.as_str() {
        "board" => {
            let mut board = layout(&item.state)?;

            for place in board.placements.values_mut() {
                remap(&mut place.item_id, ids);
                references.insert(place.item_id.clone());
            }

            item.state = save_layout(&[], &board)?;
        }
        "collection" => {
            let mut picks = picked(item)?.into_iter().collect::<Vec<_>>();

            for pick in &mut picks {
                remap(pick, ids);
                references.insert(pick.clone());
            }

            item.state = serde_json::to_vec(&picks).map_err(Error::internal)?;
        }
        "document" => {
            item.state = remap_document(&item.state, ids, assets)?;
        }
        _ => {}
    }

    Ok(())
}

fn add_folders(target: &mut Layout, roots: &[String], ids: &IdMap) -> Result<()> {
    let mut x = target
        .placements
        .values()
        .map(|place| place.x + place.width + 40.)
        .reduce(f64::max)
        .unwrap_or_default();

    for root in roots {
        let place = Placement {
            id: id(),
            item_id: ids[root].clone(),
            x,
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
        };
        place.validate()?;
        x += place.width + 40.;
        target
            .placements
            .insert(place.id.clone(), place);
    }

    Ok(())
}

impl App {
    pub async fn copy_boards(
        &self,
        actor: &Actor,
        roots: &[String],
        destination: &str,
    ) -> Result<IdMap> {
        if !(1..=100).contains(&roots.len()) {
            return Err(Error::Invalid(
                "Choose 1 to 100 boards",
            ));
        }

        let mut store = self.db.begin().await?;
        let source = store.workspace_of(&roots[0]).await?;
        let workspace = store.workspace_of(destination).await?;

        for space in BTreeSet::from([&source, &workspace]) {
            store.lock_workspace(space).await?;
        }

        authorize(
            &mut store,
            actor,
            &source,
            "knowledge:read",
        )
        .await?;
        authorize(
            &mut store,
            actor,
            &workspace,
            "knowledge:write",
        )
        .await?;

        let user = &actor.user().id;
        let mut target = store
            .visible_item(&workspace, user, destination)
            .await?;

        if !target.is_board() || store.has_public_ancestor(destination).await? {
            return Err(Error::Invalid(
                "Choose a destination board without nested public sharing",
            ));
        }

        store.load_state(&mut target).await?;
        let mut items = Vec::new();
        let mut ids = IdMap::new();
        let mut assets = BTreeSet::new();
        let mut versions = BTreeMap::new();

        for root in roots {
            let tree = store
                .copy_tree(
                    &source,
                    user,
                    root,
                    1000 - items.len(),
                )
                .await?;

            for item in tree {
                if ids.insert(item.id.clone(), id()).is_some() {
                    return Err(Error::Invalid(
                        "Select non-overlapping board trees",
                    ));
                }

                if let Some(master) = &item.master
                    && versions.get(&master.id) != Some(&master.version)
                {
                    return Err(Error::Invalid(
                        "A snapshot points to a historical master version",
                    ));
                }

                versions.insert(item.id.clone(), item.version);

                if !item.asset_id.is_empty() {
                    assets.insert(item.asset_id.clone());
                }

                if item.kind == "document" {
                    assets.extend(document_assets(&item.state)?);
                }

                items.push(item);
            }
        }

        if let Some(limit) = store
            .workspace_quotas(&workspace)
            .await?
            .item_limit
            && store
                .workspace_item_count(&workspace)
                .await?
                .saturating_add(items.len() as u32)
                > limit
        {
            return Err(Error::Invalid(
                "Workspace item limit reached",
            ));
        }

        let mut next = layout(&target.state)?;
        add_folders(&mut next, roots, &ids)?;
        let files = prepare_assets(
            &mut store, actor, &source, &workspace, assets,
        )
        .await?;
        let mut references = BTreeSet::new();

        for item in &mut items {
            item.parent = ids
                .get(&item.parent)
                .cloned()
                .unwrap_or_else(|| target.id.clone());
            item.id = ids[&item.id].clone();
            item.workspace_id.clone_from(&workspace);
            item.author.clone_from(user);
            item.epoch = 1;
            item.version = 1;
            item.updated_at = now();
            rewrite(
                item,
                &ids,
                &files,
                &mut references,
            )?;
            store.insert_item(item, actor).await?;
        }

        store
            .visible_kinds(&workspace, user, &references)
            .await?;

        for item in &items {
            if item.is_board() {
                store
                    .index_layout(
                        &item.id,
                        &layout(&item.state)?,
                    )
                    .await?;
            }

            update_links(&mut store, item, actor).await?;
        }

        target.state = save_layout(&target.state, &next)?;
        advance(&mut target);
        store.index_layout(destination, &next).await?;
        store
            .update_item(&target, actor, "layout")
            .await?;

        self.finish_with_files(store, &target, &files)
            .await?;

        Ok(ids)
    }

    pub(crate) async fn finish_with_files(
        &self,
        store: Store,
        target: &Item,
        files: &IdMap,
    ) -> Result<()> {
        let mut written = Vec::new();
        let result = async {
            for (old, new) in files {
                let bytes = self.blobs.get(old).await?;
                self.blobs.put(new, bytes).await?;
                written.push(new);
            }

            self.finish(store, target).await
        }
        .await;

        if let Err(error) = result {
            for asset in written {
                if let Err(cleanup) = self.blobs.remove(asset).await {
                    tracing::error!(?cleanup, %asset, "Failed to clean up copied file");
                }
            }

            return Err(error);
        }

        Ok(())
    }
}

async fn prepare_assets(
    store: &mut Store,
    actor: &Actor,
    source: &str,
    workspace: &str,
    assets: BTreeSet<String>,
) -> Result<IdMap> {
    let mut files = IdMap::new();

    if assets.is_empty() {
        return Ok(files);
    }

    authorize(
        store,
        actor,
        workspace,
        "assets:write",
    )
    .await?;
    let mut total = 0i64;
    let mut copies = Vec::new();

    for old in assets {
        let mut asset = store.asset(&old).await?;

        if asset.workspace_id != source {
            return Err(Error::Forbidden);
        }

        total = total.saturating_add(asset.size);
        asset.id = id();
        asset.workspace_id = workspace.to_owned();
        asset.uploader.clone_from(&actor.user().id);
        files.insert(old, asset.id.clone());
        copies.push(asset);
    }

    check_storage_quota(store, workspace, total).await?;

    for asset in copies {
        store.save_asset(&asset).await?;
    }

    Ok(files)
}
