use mind_domain::{Actor, Error, Item, Result, User, Workspace};
use mind_persistence::Store;

use crate::{App, Event};

pub(crate) async fn authorize(
    store: &mut Store,
    actor: &Actor,
    workspace_id: &str,
    scope: &str,
) -> Result<Workspace> {
    let user = &actor.user().id;
    let workspace = store.workspace(user, workspace_id).await?;

    if scope != "knowledge:read" && !workspace.role.can_edit() {
        return Err(Error::Forbidden);
    }

    if let Actor::Mcp(connection) = actor {
        let grants = store.connections(user, workspace_id).await?;

        if !workspace.role.can_edit()
            || !grants.iter().any(|grant| {
                grant.id == connection.id && grant.scopes.iter().any(|s| s == scope)
            })
        {
            return Err(Error::Forbidden);
        }
    }

    Ok(workspace)
}

pub(crate) async fn access(
    store: &mut Store,
    actor: &Actor,
    id: &str,
    scope: &str,
) -> Result<(Workspace, Item)> {
    let workspace_id = store.workspace_of(id).await?;

    if scope != "knowledge:read" {
        store.lock_workspace(&workspace_id).await?;
    }

    let workspace = authorize(
        store,
        actor,
        &workspace_id,
        scope,
    )
    .await?;
    let item = store
        .visible_item(
            &workspace_id,
            &actor.user().id,
            id,
        )
        .await?;

    Ok((workspace, item))
}

impl App {
    pub async fn set_visibility(
        &self,
        user: &User,
        id: &str,
        visibility: &str,
        readers: Vec<String>,
    ) -> Result<()> {
        let mut store = self.db.begin().await?;
        let (workspace, mut item) = access(
            &mut store,
            &Actor::Human(user.clone()),
            id,
            "knowledge:write",
        )
        .await?;

        if item.author != user.id || workspace.home == id {
            return Err(Error::Forbidden);
        }

        if !matches!(
            visibility,
            "workspace" | "private" | "restricted"
        ) || (visibility != "restricted" && !readers.is_empty())
        {
            return Err(Error::Invalid(
                "Invalid visibility settings",
            ));
        }

        let members = store.members(&workspace.id).await?;

        for reader in &readers {
            if reader == &user.id
                || !members
                    .iter()
                    .any(|member| &member.user.id == reader)
            {
                return Err(Error::Invalid(
                    "Select other members of this workspace",
                ));
            }
        }

        item.visibility = visibility.to_owned();
        item.readers = readers;
        store.set_access(&item).await?;
        store.commit().await?;
        self.emit(Event::AccessChanged);

        Ok(())
    }
}
