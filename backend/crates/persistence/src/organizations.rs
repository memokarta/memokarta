use mind_domain::{Error, Invitation, Member, Result, Role, Workspace, digest, now};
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

impl Store {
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
            "DELETE FROM requests WHERE board_id IN
             (SELECT id FROM items WHERE workspace_id = $1) AND user_id = $2 AND status = 'pending'",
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
