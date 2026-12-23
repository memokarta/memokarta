use mind_domain::{
    AdminOverview, AdminUser, Error, Result, User, WorkspaceQuotas, WorkspaceSummary,
};

use crate::{App, Event, MAX_WORKSPACE_STORAGE};

impl App {
    pub fn is_operator(&self, user: &User) -> bool {
        user.operator
    }

    pub async fn bootstrap_operators(&self) -> Result<()> {
        let mut store = self.db.begin().await?;

        store
            .bootstrap_operators(&self.settings.operators)
            .await?;

        store.commit().await
    }

    pub async fn admin_overview(&self, user: &User) -> Result<AdminOverview> {
        let mut store = self.db.begin().await?;

        if !store.is_operator(&user.id).await? {
            return Err(Error::Forbidden);
        }

        store
            .admin_overview(MAX_WORKSPACE_STORAGE)
            .await
    }

    pub async fn set_workspace_quotas(
        &self,
        user: &User,
        workspace: &str,
        mut quotas: WorkspaceQuotas,
    ) -> Result<WorkspaceSummary> {
        quotas.validate()?;

        let mut store = self.db.begin().await?;

        if !store.is_operator(&user.id).await? {
            return Err(Error::Forbidden);
        }

        store.lock_workspace(workspace).await?;

        let current = store
            .set_workspace_quotas(workspace, &quotas)
            .await?;

        // Personal workspaces cannot invite other members; keep member_limit unset.
        let summary = if current.personal && quotas.member_limit.is_some() {
            quotas.member_limit = None;
            store
                .set_workspace_quotas(workspace, &quotas)
                .await?
        } else {
            current
        };

        store.commit().await?;

        Ok(summary)
    }

    pub async fn set_operator(
        &self,
        actor: &User,
        target_user_id: &str,
        operator: bool,
    ) -> Result<AdminUser> {
        let mut store = self.db.begin().await?;

        if !store.is_operator(&actor.id).await? {
            return Err(Error::Forbidden);
        }

        if !operator && target_user_id == actor.id {
            return Err(Error::Invalid(
                "You cannot remove your own operator access",
            ));
        }

        if !operator && store.operator_count().await? <= 1 {
            return Err(Error::Invalid(
                "At least one operator is required",
            ));
        }

        let updated = store
            .set_operator(target_user_id, operator)
            .await?;

        store.commit().await?;
        self.emit(Event::AccessChanged);

        Ok(updated)
    }
}
