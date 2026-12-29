use std::collections::HashSet;

use mind_domain::{Actor, Board, Error, Item, Result, Share, User, secret};
use mind_persistence::Store;

use crate::{App, Event, access::access, boards::project};

pub enum PublicView {
    Board(Box<Board>),
    Document(
        Box<Item>,
        Vec<(String, String)>,
    ),
}

fn redact(item: &mut Item) {
    item.readers.clear();
    item.author.clear();
    item.workspace_id.clear();
    item.parent.clear();
    item.state.clear();
    item.master = None;
    item.content.notes.clear();
    item.note_count = 0;
    item.open_actions = 0;

    if item.is_board() {
        for key in [
            "sections_id",
            "legend_id",
            "start_frame_id",
            "mobile_focus_id",
        ] {
            item.content.properties.remove(key);
        }
    }

    // A public board link never grants access to workspace destinations.
    for row in item.content.rows.iter_mut().chain(
        item.content
            .columns
            .iter_mut()
            .flat_map(|column| &mut column.rows),
    ) {
        row.item_id.clear();
        row.board_id.clear();
        row.frame_id.clear();
    }

    if matches!(
        item.kind.as_str(),
        "image" | "bookmark"
    ) {
        item.content.properties.retain(|name, value| {
            !name.ends_with("_id") || mind_domain::check_id(value).is_err()
        });
    }
}

async fn shareable(store: &mut Store, item: &Item) -> Result<bool> {
    Ok(matches!(
        item.kind.as_str(),
        "board" | "document"
    ) && store.shareable(&item.id).await?)
}

pub(crate) async fn share_scope(
    store: &mut Store,
    token: &str,
) -> Result<(User, String, HashSet<String>)> {
    let (issuer, root, nested) = store.share_root(token).await?;
    let (workspace, item) = access(
        store,
        &Actor::Human(issuer.clone()),
        &root,
        "knowledge:read",
    )
    .await?;

    if !workspace.role.can_edit() || !shareable(store, &item).await? {
        return Err(Error::NotFound);
    }

    let ids = store.shared_ids(&root, nested).await?;

    Ok((
        issuer,
        root,
        ids.into_iter().collect(),
    ))
}

impl App {
    pub async fn create_share(
        &self,
        user: &User,
        id: &str,
        nested: bool,
    ) -> Result<String> {
        let mut store = self.db.begin().await?;
        let (_, item) = access(
            &mut store,
            &Actor::Human(user.clone()),
            id,
            "knowledge:write",
        )
        .await?;

        if !shareable(&mut store, &item).await? {
            return Err(Error::Forbidden);
        }

        let token = secret();

        store
            .create_share(user, id, nested, &token)
            .await?;
        store.commit().await?;

        Ok(format!(
            "{}/share/{token}",
            self.settings.origin
        ))
    }

    pub async fn shares(&self, user: &User, id: &str) -> Result<(Vec<Share>, bool)> {
        let mut store = self.db.begin().await?;
        let (workspace, item) = access(
            &mut store,
            &Actor::Human(user.clone()),
            id,
            "knowledge:read",
        )
        .await?;

        let can_create = workspace.role.can_edit() && shareable(&mut store, &item).await?;
        let mut list = if workspace.role.manages() {
            store.list_all_shares(id).await?
        } else {
            store.list_shares(user, id).await?
        };

        for share in &mut list {
            if !share.url.is_empty() {
                share.url = format!(
                    "{}/share/{}",
                    self.settings.origin, share.url
                );
            }
        }

        Ok((list, can_create))
    }

    pub async fn revoke_share(&self, user: &User, id: &str) -> Result<()> {
        let mut store = self.db.begin().await?;
        let Some((item_id, issued_by)) = store.share_target(id).await? else {
            return Ok(());
        };

        if issued_by != user.id {
            let (workspace, _) = access(
                &mut store,
                &Actor::Human(user.clone()),
                &item_id,
                "knowledge:read",
            )
            .await?;

            if !workspace.role.manages() {
                return Err(Error::Forbidden);
            }
        }

        store.revoke_share(id).await?;
        store.commit().await?;
        self.emit(Event::AccessChanged);

        Ok(())
    }

    pub async fn read_share(&self, token: &str, target: &str) -> Result<PublicView> {
        let mut store = self.db.begin().await?;
        let (user, root, ids) = share_scope(&mut store, token).await?;
        let id = if target.is_empty() { &root } else { target };

        if !ids.contains(id) {
            return Err(Error::NotFound);
        }

        let actor = Actor::Human(user);
        let (_, mut item) = access(
            &mut store,
            &actor,
            id,
            "knowledge:read",
        )
        .await?;

        if item.kind == "document" {
            // A raw sync state can contain tombstones and internal metadata.
            // Only project current attachments, never the underlying sync history.
            let media = store.document_media(&item.id).await?;
            redact(&mut item);

            return Ok(PublicView::Document(
                Box::new(item),
                media,
            ));
        }

        let mut board = project(
            &mut store, &actor, item, false,
        )
        .await?;

        board
            .items
            .retain(|child| ids.contains(&child.id));
        board
            .layout
            .retain(|placement| ids.contains(&placement.item_id));
        board.ancestors.clear();
        redact(&mut board.board);
        board.items.iter_mut().for_each(redact);

        Ok(PublicView::Board(Box::new(
            board,
        )))
    }
}
