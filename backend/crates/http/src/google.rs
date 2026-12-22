use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use mind_domain::{Error, LoginChallenge, Provider, Result, VerifiedIdentity, email};
use openidconnect::{
    AuthorizationCode, ClientId, ClientSecret, CsrfToken, EndpointMaybeSet, EndpointNotSet,
    EndpointSet, IssuerUrl, Nonce, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, Scope,
    TokenResponse,
    core::{CoreAuthenticationFlow, CoreClient, CoreProviderMetadata},
    reqwest,
};
use tokio::sync::Mutex;

type Client = CoreClient<
    EndpointSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointMaybeSet,
    EndpointMaybeSet,
>;

#[derive(Clone)]
pub struct Google {
    client_id: ClientId,
    secret: ClientSecret,
    redirect: RedirectUrl,
    http: reqwest::Client,
    cached: Arc<Mutex<Option<(Instant, Client)>>>,
}

impl Google {
    pub fn new(origin: &str, id: String, secret: String) -> anyhow::Result<Self> {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(12))
            .build()?;

        Ok(Self {
            client_id: ClientId::new(id),
            secret: ClientSecret::new(secret),
            redirect: RedirectUrl::new(format!(
                "{origin}/auth/google/callback"
            ))?,
            http,
            cached: Default::default(),
        })
    }

    async fn client(&self) -> Result<Client> {
        let mut cached = self.cached.lock().await;

        if let Some((at, client)) = &*cached
            && at.elapsed() < Duration::from_secs(600)
        {
            return Ok(client.clone());
        }

        let issuer = IssuerUrl::new("https://accounts.google.com".into())
            .map_err(Error::internal)?;
        let metadata = CoreProviderMetadata::discover_async(issuer, &self.http)
            .await
            .map_err(Error::internal)?;
        let client = CoreClient::from_provider_metadata(
            metadata,
            self.client_id.clone(),
            Some(self.secret.clone()),
        )
        .set_redirect_uri(self.redirect.clone());

        *cached = Some((Instant::now(), client.clone()));

        Ok(client)
    }

    pub(crate) async fn start(
        &self,
        invitation: String,
        return_to: String,
    ) -> Result<(String, LoginChallenge)> {
        let client = self.client().await?;
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let (url, csrf, nonce) = client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                CsrfToken::new_random,
                Nonce::new_random,
            )
            .add_scope(Scope::new("email".into()))
            .add_scope(Scope::new("profile".into()))
            .set_pkce_challenge(challenge)
            .url();

        Ok((
            url.to_string(),
            LoginChallenge {
                state: csrf.secret().clone(),
                nonce: nonce.secret().clone(),
                verifier: verifier.secret().clone(),
                invitation,
                return_to,
            },
        ))
    }

    pub(crate) async fn verify(
        &self,
        code: String,
        challenge: &LoginChallenge,
    ) -> Result<VerifiedIdentity> {
        let client = self.client().await?;
        let token = client
            .exchange_code(AuthorizationCode::new(code))
            .map_err(Error::internal)?
            .set_pkce_verifier(PkceCodeVerifier::new(
                challenge.verifier.clone(),
            ))
            .request_async(&self.http)
            .await
            .map_err(|_| Error::Unauthenticated)?;

        let id_token = token.id_token().ok_or(Error::Unauthenticated)?;
        let verifier = client.id_token_verifier();
        let nonce = Nonce::new(challenge.nonce.clone());
        let claims = id_token
            .claims(&verifier, &nonce)
            .map_err(|_| Error::Unauthenticated)?;

        if claims.email_verified() != Some(true) {
            return Err(Error::Unauthenticated);
        }

        let email = email(
            claims
                .email()
                .ok_or(Error::Unauthenticated)?
                .as_str(),
        )?;
        let name = claims
            .name()
            .and_then(|name| name.get(None))
            .map_or_else(
                || email.clone(),
                |name| name.to_string(),
            );

        Ok(VerifiedIdentity {
            provider: Provider::Google,
            issuer: claims.issuer().to_string(),
            subject: claims.subject().to_string(),
            email,
            name,
        })
    }
}
