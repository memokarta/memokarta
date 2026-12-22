use mind_domain::{
    Actor, AgentIdentity, Authorization, DAY, Error, OAuthClient, Result, User,
    check_scopes, id, label, now, secret,
};
use mind_persistence::Store;

use crate::{App, Event};

async fn validate_grant(
    store: &mut Store,
    user: &User,
    workspace: &str,
    scopes: &[String],
) -> Result<()> {
    check_scopes(scopes)?;

    if !store
        .workspace(&user.id, workspace)
        .await?
        .role
        .can_edit()
    {
        return Err(Error::Forbidden);
    }

    Ok(())
}

pub const ACCESS_SECONDS: i64 = 3600;

impl App {
    pub async fn agents(&self, user: &User, workspace: &str) -> Result<Vec<AgentIdentity>> {
        let mut store = self.db.begin().await?;

        store.workspace(&user.id, workspace).await?;

        store.agents(&user.id, workspace).await
    }

    pub async fn connect_agent(
        &self,
        user: &User,
        workspace: &str,
        name: &str,
        scopes: Vec<String>,
    ) -> Result<String> {
        let mut store = self.db.begin().await?;

        validate_grant(
            &mut store, user, workspace, &scopes,
        )
        .await?;

        let identity = AgentIdentity {
            id: id(),
            user: user.clone(),
            workspace_id: workspace.into(),
            name: label(name)?,
            scopes,
            created_at: now(),
        };
        let token = secret();

        store
            .issue_agent(
                &identity,
                &token,
                "",
                now() + 90 * DAY,
            )
            .await?;
        store.commit().await?;

        Ok(token)
    }

    pub async fn revoke_agent(&self, user: &User, agent: &str) -> Result<()> {
        let mut store = self.db.begin().await?;

        store.revoke_agent(&user.id, agent).await?;
        store.commit().await?;
        self.emit(Event::AccessChanged);

        Ok(())
    }

    async fn authenticated_grant(&self, token: &str) -> Result<(Store, AgentIdentity)> {
        let mut store = self.db.begin().await?;
        let agent = store.authenticate_agent(token).await?;

        validate_grant(
            &mut store,
            &agent.user,
            &agent.workspace_id,
            &agent.scopes,
        )
        .await?;

        Ok((store, agent))
    }

    pub async fn authenticate(&self, token: &str) -> Result<Actor> {
        let (_, agent) = self.authenticated_grant(token).await?;

        Ok(Actor::Agent(agent))
    }

    pub async fn changed_resources(&self, token: &str, item: &str) -> Result<Vec<String>> {
        let (mut store, agent) = self.authenticated_grant(token).await?;

        store
            .changed_resources(
                &agent.workspace_id,
                &agent.user.id,
                item,
            )
            .await
    }

    pub async fn register_client(&self, client: &OAuthClient) -> Result<()> {
        let mut store = self.db.begin().await?;

        store.register_client(client).await?;

        store.commit().await
    }

    pub async fn client(&self, client_id: &str) -> Result<OAuthClient> {
        self.db.begin().await?.client(client_id).await
    }

    pub async fn approve(&self, user: &User, request: &Authorization) -> Result<String> {
        let mut store = self.db.begin().await?;
        let client = store.client(&request.client_id).await?;

        if !client.redirects.contains(&request.redirect_uri) {
            return Err(Error::Invalid(
                "Invalid redirect address",
            ));
        }

        validate_grant(
            &mut store,
            user,
            &request.workspace_id,
            &request.scopes,
        )
        .await?;

        let code = secret();

        store.save_code(user, request, &code).await?;
        store.commit().await?;

        Ok(code)
    }

    pub async fn redeem(
        &self,
        code: &str,
        client_id: &str,
        redirect: &str,
        challenge: &str,
    ) -> Result<TokenPair> {
        let mut store = self.db.begin().await?;
        let approved = store
            .consume_code(
                code, client_id, redirect, challenge,
            )
            .await?;
        let auth = approved.authorization;

        validate_grant(
            &mut store,
            &approved.user,
            &auth.workspace_id,
            &auth.scopes,
        )
        .await?;

        let identity = AgentIdentity {
            id: id(),
            user: approved.user,
            workspace_id: auth.workspace_id,
            name: approved.client.name,
            scopes: auth.scopes,
            created_at: now(),
        };
        let token = secret();

        store
            .issue_agent(
                &identity,
                &token,
                client_id,
                now() + ACCESS_SECONDS * 1000,
            )
            .await?;
        let refresh = secret();

        store
            .save_refresh(&identity.id, &refresh)
            .await?;
        store.commit().await?;

        Ok(TokenPair {
            access: token,
            refresh,
            scopes: identity.scopes,
        })
    }

    pub async fn refresh(&self, token: &str, client_id: &str) -> Result<TokenPair> {
        let mut store = self.db.begin().await?;
        let access = secret();
        let identity = store
            .rotate(
                token,
                client_id,
                &access,
                now() + ACCESS_SECONDS * 1000,
            )
            .await?;

        let Some(identity) = identity else {
            store.commit().await?;
            self.emit(Event::AccessChanged);

            return Err(Error::Unauthenticated);
        };

        validate_grant(
            &mut store,
            &identity.user,
            &identity.workspace_id,
            &identity.scopes,
        )
        .await?;

        let refresh = secret();

        store
            .save_refresh(&identity.id, &refresh)
            .await?;
        store.commit().await?;

        Ok(TokenPair {
            access,
            refresh,
            scopes: identity.scopes,
        })
    }
}

pub struct TokenPair {
    pub access: String,
    pub refresh: String,
    pub scopes: Vec<String>,
}
