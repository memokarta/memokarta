use mind_domain::{
    AdminOverview, AdminUser, Error, Invitation, Member, Result, Role, Workspace,
    WorkspaceQuotas, WorkspaceSummary, digest, now,
};
use sqlx::{Row, any::AnyRow};

use crate::{DbResult, Store, accounts::user};

fn workspace(row: &AnyRow) -> Result<Workspace> {
    Ok(Workspace {
        id: row.try_get("id").db()?,
        home: row.try_get("home").db()?,
        name: row.try_get("name").db()?,
        personal: row
            .try_get::<Option<String>, _>("personal_user")
            .db()?
            .is_some(),
        role: Role::parse(&row.try_get::<String, _>("role").db()?)?,
    })
}

fn invitation(row: &AnyRow) -> Result<Invitation> {
    Ok(Invitation {
        id: row.try_get("id").db()?,
        workspace_id: row.try_get("workspace_id").db()?,
        email: row.try_get("email").db()?,
        role: Role::parse(&row.try_get::<String, _>("role").db()?)?,
        expires_at: row.try_get("expires_at").db()?,
    })
}

fn workspace_summary(row: &AnyRow) -> Result<WorkspaceSummary> {
    let member_limit = row
        .try_get::<Option<i64>, _>("member_limit")
        .db()?
        .map(|value| value as u32);
    let item_limit = row
        .try_get::<Option<i64>, _>("item_limit")
        .db()?
        .map(|value| value as u32);

    Ok(WorkspaceSummary {
        id: row.try_get("id").db()?,
        name: row.try_get("name").db()?,
        personal: row
            .try_get::<Option<String>, _>("personal_user")
            .db()?
            .is_some(),
        owner_name: row.try_get("owner_name").db()?,
        owner_email: row.try_get("owner_email").db()?,
        created_at: row.try_get("created_at").db()?,
        storage_used_bytes: row.try_get("storage_used_bytes").db()?,
        member_count: row.try_get::<i64, _>("member_count").db()? as u32,
        item_count: row.try_get::<i64, _>("item_count").db()? as u32,
        quotas: WorkspaceQuotas {
            storage_bytes: row.try_get("storage_quota_bytes").db()?,
            member_limit,
            item_limit,
        },
    })
}

impl Store {
    pub async fn workspace_quotas(&mut self, workspace: &str) -> Result<WorkspaceQuotas> {
        let row = sqlx::query(
            "SELECT storage_quota_bytes, member_limit, item_limit
             FROM workspaces WHERE id = $1",
        )
        .bind(workspace)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        Ok(WorkspaceQuotas {
            storage_bytes: row.try_get("storage_quota_bytes").db()?,
            member_limit: row
                .try_get::<Option<i64>, _>("member_limit")
                .db()?
                .map(|value| value as u32),
            item_limit: row
                .try_get::<Option<i64>, _>("item_limit")
                .db()?
                .map(|value| value as u32),
        })
    }

    pub async fn set_workspace_quotas(
        &mut self,
        workspace: &str,
        quotas: &WorkspaceQuotas,
    ) -> Result<WorkspaceSummary> {
        let result = sqlx::query(
            "UPDATE workspaces
             SET storage_quota_bytes = $1, member_limit = $2, item_limit = $3
             WHERE id = $4",
        )
        .bind(quotas.storage_bytes)
        .bind(quotas.member_limit.map(i64::from))
        .bind(quotas.item_limit.map(i64::from))
        .bind(workspace)
        .execute(&mut *self.tx)
        .await
        .db()?;

        if result.rows_affected() != 1 {
            return Err(Error::NotFound);
        }

        let row = sqlx::query(
            "SELECT w.id, w.name, w.personal_user, w.created_at,
                    w.storage_quota_bytes, w.member_limit, w.item_limit,
                    COALESCE(o.name, '') AS owner_name,
                    COALESCE(o.email, '') AS owner_email,
                    (SELECT COUNT(*) FROM members m WHERE m.workspace_id = w.id) AS member_count,
                    (SELECT COUNT(*) FROM items i WHERE i.workspace_id = w.id) AS item_count,
                    (SELECT CAST(COALESCE(SUM(a.size_bytes), 0) AS BIGINT)
                     FROM assets a WHERE a.workspace_id = w.id) AS storage_used_bytes
             FROM workspaces w
             LEFT JOIN members om ON om.workspace_id = w.id AND om.role = 'owner'
             LEFT JOIN users o ON o.id = om.user_id
             WHERE w.id = $1",
        )
        .bind(workspace)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        workspace_summary(&row)
    }

    pub async fn admin_overview(
        &mut self,
        default_storage_quota_bytes: i64,
    ) -> Result<AdminOverview> {
        let total_users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&mut *self.tx)
            .await
            .db()?;
        let workspaces = sqlx::query(
            "SELECT w.id, w.name, w.personal_user, w.created_at,
                    w.storage_quota_bytes, w.member_limit, w.item_limit,
                    COALESCE(o.name, '') AS owner_name,
                    COALESCE(o.email, '') AS owner_email,
                    (SELECT COUNT(*) FROM members m WHERE m.workspace_id = w.id) AS member_count,
                    (SELECT COUNT(*) FROM items i WHERE i.workspace_id = w.id) AS item_count,
                    (SELECT CAST(COALESCE(SUM(a.size_bytes), 0) AS BIGINT)
                     FROM assets a WHERE a.workspace_id = w.id) AS storage_used_bytes
             FROM workspaces w
             LEFT JOIN members om ON om.workspace_id = w.id AND om.role = 'owner'
             LEFT JOIN users o ON o.id = om.user_id
             ORDER BY w.personal_user IS NOT NULL, w.created_at DESC, w.id",
        )
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(workspace_summary)
        .collect::<Result<Vec<_>>>()?;

        let users = sqlx::query(
            "SELECT u.id, u.name, u.email, u.operator, u.created_at,
                    (SELECT COUNT(*) FROM members m WHERE m.user_id = u.id) AS workspace_count
             FROM users u
             ORDER BY u.operator DESC, u.created_at DESC, u.id",
        )
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(|row| {
            Ok(AdminUser {
                id: row.try_get("id").db()?,
                name: row.try_get("name").db()?,
                email: row.try_get("email").db()?,
                operator: row.try_get::<i64, _>("operator").db()? == 1,
                created_at: row.try_get("created_at").db()?,
                workspace_count: row.try_get::<i64, _>("workspace_count").db()? as u32,
            })
        })
        .collect::<Result<Vec<_>>>()?;

        Ok(AdminOverview {
            total_users: total_users as u32,
            default_storage_quota_bytes,
            workspaces,
            users,
        })
    }

    pub async fn workspace_member_count(&mut self, workspace: &str) -> Result<u32> {
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM members WHERE workspace_id = $1")
                .bind(workspace)
                .fetch_one(&mut *self.tx)
                .await
                .db()?;

        Ok(count as u32)
    }

    pub async fn workspace_item_count(&mut self, workspace: &str) -> Result<u32> {
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM items WHERE workspace_id = $1")
                .bind(workspace)
                .fetch_one(&mut *self.tx)
                .await
                .db()?;

        Ok(count as u32)
    }

    pub async fn create_workspace(&mut self, space: &Workspace, owner: &str) -> Result<()> {
        sqlx::query(
            "INSERT INTO workspaces (id, name, home, personal_user, created_at)
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(&space.id)
        .bind(&space.name)
        .bind(&space.home)
        .bind(space.personal.then_some(owner))
        .bind(now())
        .execute(&mut *self.tx)
        .await
        .db()?;

        self.add_member(&space.id, owner, Role::Owner)
            .await
    }

    pub async fn rename_workspace(&mut self, workspace: &str, name: &str) -> Result<()> {
        sqlx::query("UPDATE workspaces SET name = $1 WHERE id = $2")
            .bind(name)
            .bind(workspace)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn delete_workspace(&mut self, workspace: &str) -> Result<()> {
        sqlx::query("DELETE FROM workspaces WHERE id = $1 AND personal_user IS NULL")
            .bind(workspace)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn workspace(
        &mut self,
        user_id: &str,
        workspace_id: &str,
    ) -> Result<Workspace> {
        let row = sqlx::query(
            "SELECT w.*, m.role FROM workspaces w JOIN members m ON w.id = m.workspace_id
             WHERE m.user_id = $1 AND w.id = $2",
        )
        .bind(user_id)
        .bind(workspace_id)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        workspace(&row)
    }

    pub async fn workspaces(&mut self, user_id: &str) -> Result<Vec<Workspace>> {
        sqlx::query(
            "SELECT w.*, m.role FROM workspaces w JOIN members m ON w.id = m.workspace_id
             WHERE m.user_id = $1 ORDER BY w.personal_user IS NULL, w.created_at, w.id",
        )
        .bind(user_id)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(workspace)
        .collect()
    }

    pub async fn members(&mut self, workspace: &str) -> Result<Vec<Member>> {
        sqlx::query(
            "SELECT m.user_id, m.role, u.name, u.email FROM members m
             JOIN users u ON u.id = m.user_id WHERE m.workspace_id = $1 ORDER BY u.name",
        )
        .bind(workspace)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(|row| {
            Ok(Member {
                user: user(row)?,
                role: Role::parse(&row.try_get::<String, _>("role").db()?)?,
            })
        })
        .collect()
    }

    pub async fn add_member(
        &mut self,
        workspace: &str,
        user_id: &str,
        role: Role,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO members (workspace_id, user_id, role) VALUES ($1, $2, $3)",
        )
        .bind(workspace)
        .bind(user_id)
        .bind(role.key())
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn set_role(
        &mut self,
        workspace: &str,
        user_id: &str,
        role: Role,
    ) -> Result<()> {
        sqlx::query(
            "UPDATE members SET role = $1 WHERE workspace_id = $2 AND user_id = $3",
        )
        .bind(role.key())
        .bind(workspace)
        .bind(user_id)
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn revoke_delegations(
        &mut self,
        workspace: &str,
        user_id: &str,
    ) -> Result<()> {
        for statement in [
            "DELETE FROM agents WHERE workspace_id = $1 AND user_id = $2",
            "DELETE FROM oauth_codes WHERE workspace_id = $1 AND user_id = $2",
            "DELETE FROM invitations WHERE workspace_id = $1 AND issued_by = $2",
            "DELETE FROM shares WHERE item_id IN
             (SELECT id FROM items WHERE workspace_id = $1) AND issued_by = $2",
        ] {
            sqlx::query(statement)
                .bind(workspace)
                .bind(user_id)
                .execute(&mut *self.tx)
                .await
                .db()?;
        }

        Ok(())
    }

    pub async fn remove_member(&mut self, workspace: &str, user_id: &str) -> Result<()> {
        sqlx::query(
            "DELETE FROM grants WHERE user_id = $1
             AND item_id IN (SELECT id FROM items WHERE workspace_id = $2)",
        )
        .bind(user_id)
        .bind(workspace)
        .execute(&mut *self.tx)
        .await
        .db()?;

        sqlx::query("DELETE FROM members WHERE workspace_id = $1 AND user_id = $2")
            .bind(workspace)
            .bind(user_id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn create_invite(
        &mut self,
        invite: &Invitation,
        issuer: &str,
        token: &str,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO invitations
             (id, workspace_id, email, role, expires_at, token_hash, issued_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (workspace_id, email) DO UPDATE SET
                 id = excluded.id, role = excluded.role, expires_at = excluded.expires_at,
                 token_hash = excluded.token_hash, issued_by = excluded.issued_by",
        )
        .bind(&invite.id)
        .bind(&invite.workspace_id)
        .bind(&invite.email)
        .bind(invite.role.key())
        .bind(invite.expires_at)
        .bind(digest(token))
        .bind(issuer)
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn invitations(&mut self, workspace: &str) -> Result<Vec<Invitation>> {
        sqlx::query("SELECT * FROM invitations WHERE workspace_id = $1 AND expires_at > $2")
            .bind(workspace)
            .bind(now())
            .fetch_all(&mut *self.tx)
            .await
            .db()?
            .iter()
            .map(invitation)
            .collect()
    }

    pub async fn consume_invite(&mut self, hash: &str, email: &str) -> Result<Invitation> {
        let row = sqlx::query(
            "DELETE FROM invitations WHERE token_hash = $1 AND email = $2 AND expires_at > $3
             RETURNING id, workspace_id, email, role, expires_at",
        )
        .bind(hash)
        .bind(email)
        .bind(now())
        .fetch_optional(&mut *self.tx)
        .await
        .db()?
        .ok_or(Error::InvalidInvitation)?;

        invitation(&row)
    }

    pub async fn revoke_invite(
        &mut self,
        workspace: &str,
        invitation_id: &str,
    ) -> Result<()> {
        sqlx::query("DELETE FROM invitations WHERE workspace_id = $1 AND id = $2")
            .bind(workspace)
            .bind(invitation_id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }
}

impl Store {
    pub async fn revoke_issued_invites(
        &mut self,
        workspace: &str,
        user: &str,
    ) -> Result<()> {
        sqlx::query("DELETE FROM invitations WHERE workspace_id = $1 AND issued_by = $2")
            .bind(workspace)
            .bind(user)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }
}
