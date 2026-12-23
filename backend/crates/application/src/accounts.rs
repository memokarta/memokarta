use mind_domain::{
    Error, LoginChallenge, Provider, Result, Session, User, VerifiedIdentity, digest,
    email, secret,
};

use crate::{App, Event, provision};

impl App {
    pub async fn save_challenge(&self, challenge: &LoginChallenge) -> Result<()> {
        let mut store = self.db.begin().await?;

        store.save_challenge(challenge).await?;

        store.commit().await
    }

    pub async fn consume_challenge(&self, state: &str) -> Result<LoginChallenge> {
        let mut store = self.db.begin().await?;
        let challenge = store.consume_challenge(state).await?;

        store.commit().await?;

        Ok(challenge)
    }

    pub async fn sign_in(
        &self,
        login: &VerifiedIdentity,
        invitation_hash: &str,
        device: &str,
    ) -> Result<(String, Option<String>)> {
        let enabled = match login.provider {
            Provider::Local => self.settings.local,
            Provider::Google => self.settings.google,
        };

        if !enabled || login.subject.is_empty() || login.issuer.is_empty() {
            return Err(Error::Forbidden);
        }

        let address = email(&login.email)?;
        let mut store = self.db.begin().await?;
        let invitation = if invitation_hash.is_empty() {
            None
        } else {
            Some(
                store
                    .consume_invite(invitation_hash, &address)
                    .await?,
            )
        };

        // The issuer and subject are authoritative. An email collision never
        // signs someone into another provider's account.
        let (identity, user) = match store.identity(login).await? {
            Some((identity, mut user)) => {
                if user.email != address {
                    store
                        .update_verified_email(&identity, &user, &address)
                        .await?;
                    user.email = address;
                }

                // Bootstrap operator access on upgraded databases when no operator exists yet.
                if !user.operator
                    && self.settings.operators.contains(&user.email)
                    && store.operator_count().await? == 0
                {
                    store.set_operator(&user.id, true).await?;
                    user.operator = true;
                }

                (identity, user)
            }
            None => {
                let seed_operator = self.settings.operators.contains(&address);

                if !self.settings.open && invitation.is_none() && !seed_operator {
                    return Err(Error::InvitationRequired);
                }

                let mut user = login.account()?;
                user.operator = seed_operator;

                store.create_user(&user).await?;

                let identity = store.link_identity(&user, login).await?;

                provision(
                    &mut store,
                    &user,
                    "Personal".into(),
                    true,
                )
                .await?;

                (identity, user)
            }
        };

        let home = if let Some(invite) = invitation {
            store
                .lock_workspace(&invite.workspace_id)
                .await?;

            if let Some(limit) = store
                .workspace_quotas(&invite.workspace_id)
                .await?
                .member_limit
                && store
                    .workspace_member_count(&invite.workspace_id)
                    .await?
                    >= limit
            {
                return Err(Error::Invalid(
                    "Workspace member limit reached",
                ));
            }

            store
                .add_member(
                    &invite.workspace_id,
                    &user.id,
                    invite.role,
                )
                .await?;

            Some(
                store
                    .workspace(&user.id, &invite.workspace_id)
                    .await?
                    .home,
            )
        } else {
            None
        };

        let token = secret();

        store
            .create_session(
                &user, &identity, &token, device,
            )
            .await?;
        store.commit().await?;

        Ok((token, home))
    }

    pub async fn session(&self, token: &str) -> Result<Session> {
        if token.is_empty() {
            return Err(Error::Unauthenticated);
        }

        self.db
            .begin()
            .await?
            .session(token, self.settings.local)
            .await
    }

    pub async fn sessions(&self, user: &User) -> Result<Vec<Session>> {
        self.db.begin().await?.sessions(&user.id).await
    }

    pub async fn revoke_session(&self, user: &User, session: &str) -> Result<()> {
        let mut store = self.db.begin().await?;

        store.revoke_session(&user.id, session).await?;
        store.commit().await?;
        self.emit(Event::AccessChanged);

        Ok(())
    }

    pub async fn accept_invite(
        &self,
        user: &User,
        token: &str,
    ) -> Result<mind_domain::Workspace> {
        let mut store = self.db.begin().await?;
        let invite = store
            .consume_invite(&digest(token), &user.email)
            .await?;

        store
            .lock_workspace(&invite.workspace_id)
            .await?;

        if let Some(limit) = store
            .workspace_quotas(&invite.workspace_id)
            .await?
            .member_limit
            && store
                .workspace_member_count(&invite.workspace_id)
                .await?
                >= limit
        {
            return Err(Error::Invalid(
                "Workspace member limit reached",
            ));
        }

        store
            .add_member(
                &invite.workspace_id,
                &user.id,
                invite.role,
            )
            .await?;

        let workspace = store
            .workspace(&user.id, &invite.workspace_id)
            .await?;

        store.commit().await?;
        self.emit(Event::AccessChanged);

        Ok(workspace)
    }
}
