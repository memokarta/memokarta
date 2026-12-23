use mind_domain::{
    DAY, Error, Invitation, Member, Result, Role, User, Workspace, email, id, label, now,
    secret,
};
use mind_persistence::Store;

use crate::{App, Event, provision};

async fn organization(
    store: &mut Store,
    user: &User,
    workspace: &str,
) -> Result<Workspace> {
    store.lock_workspace(workspace).await?;

    let space = store.workspace(&user.id, workspace).await?;

    if space.personal || !space.role.manages() {
        return Err(Error::Forbidden);
    }

    Ok(space)
}

impl App {
    pub async fn workspaces(&self, user: &User) -> Result<Vec<Workspace>> {
        self.db
            .begin()
            .await?
            .workspaces(&user.id)
            .await
    }

    pub async fn create_organization(&self, user: &User, name: &str) -> Result<Workspace> {
        let mut store = self.db.begin().await?;
        let space = provision(
            &mut store,
            user,
            label(name)?,
            false,
        )
        .await?;

        store.commit().await?;

        Ok(space)
    }

    pub async fn members(
        &self,
        user: &User,
        workspace: &str,
    ) -> Result<(Vec<Member>, Vec<Invitation>)> {
        let mut store = self.db.begin().await?;
        let space = store.workspace(&user.id, workspace).await?;
        let members = store.members(workspace).await?;
        let invites = if space.role.manages() {
            store.invitations(workspace).await?
        } else {
            Vec::new()
        };

        Ok((members, invites))
    }

    pub async fn invite(
        &self,
        user: &User,
        workspace: &str,
        address: &str,
        role: Role,
    ) -> Result<String> {
        let mut store = self.db.begin().await?;
        let space = organization(&mut store, user, workspace).await?;
        let email = email(address)?;

        if !space.role.may_assign(role) || role == Role::Owner {
            return Err(Error::Forbidden);
        }

        let members = store.members(workspace).await?;

        if members.iter().any(|m| m.user.email == email) {
            return Err(Error::Conflict(
                "This user is already a member",
            ));
        }

        if let Some(limit) = store
            .workspace_quotas(workspace)
            .await?
            .member_limit
        {
            let pending = store.invitations(workspace).await?;
            let replacing = pending.iter().any(|entry| entry.email == email);
            let total = members.len() + pending.len() - usize::from(replacing);

            if total >= limit as usize {
                return Err(Error::Invalid(
                    "Workspace member limit reached",
                ));
            }
        }

        let invite = Invitation {
            id: id(),
            workspace_id: workspace.to_owned(),
            email,
            role,
            expires_at: now() + 7 * DAY,
        };
        let token = secret();

        store
            .create_invite(&invite, &user.id, &token)
            .await?;
        store.commit().await?;

        Ok(format!(
            "{}/invite/{token}",
            self.settings.origin
        ))
    }

    pub async fn revoke_invite(
        &self,
        user: &User,
        workspace: &str,
        invitation: &str,
    ) -> Result<()> {
        let mut store = self.db.begin().await?;

        organization(&mut store, user, workspace).await?;
        store
            .revoke_invite(workspace, invitation)
            .await?;

        store.commit().await
    }

    pub async fn change_member(
        &self,
        user: &User,
        workspace: &str,
        target: &str,
        next: Option<Role>,
    ) -> Result<()> {
        let mut store = self.db.begin().await?;
        let space = organization(&mut store, user, workspace).await?;
        let current = store.workspace(target, workspace).await?.role;

        if target == user.id
            || current == Role::Owner
            || !space.role.may_assign(current)
            || next.is_some_and(|role| !space.role.may_assign(role))
        {
            return Err(Error::Forbidden);
        }

        if next == Some(Role::Owner) {
            store
                .set_role(
                    workspace,
                    &user.id,
                    Role::Admin,
                )
                .await?;
        }

        if next.is_none_or(|role| !role.can_edit()) {
            store
                .revoke_delegations(workspace, target)
                .await?;
        } else if current.manages() && next == Some(Role::Editor) {
            store
                .revoke_issued_invites(workspace, target)
                .await?;
        }

        if let Some(role) = next {
            store.set_role(workspace, target, role).await?;
        } else {
            store.remove_member(workspace, target).await?;
        }

        store.commit().await?;
        self.emit(Event::AccessChanged);

        Ok(())
    }

    pub async fn manage_organization(
        &self,
        user: &User,
        workspace: &str,
        name: Option<&str>,
    ) -> Result<()> {
        let mut store = self.db.begin().await?;
        let space = organization(&mut store, user, workspace).await?;

        let blobs = match name {
            Some(name) => {
                store
                    .rename_workspace(workspace, &label(name)?)
                    .await?;

                Vec::new()
            }
            None if space.role == Role::Owner => {
                let ids = store.workspace_asset_ids(workspace).await?;

                store.delete_workspace(workspace).await?;

                ids
            }
            None => return Err(Error::Forbidden),
        };

        store.commit().await?;
        self.emit(Event::AccessChanged);

        for asset_id in blobs {
            if let Err(error) = self.blobs.remove(&asset_id).await {
                tracing::error!(
                    ?error,
                    asset = %asset_id,
                    workspace,
                    "Failed to remove deleted workspace file"
                );
            }
        }

        Ok(())
    }
}
