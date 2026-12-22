use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use jsonwebtoken::{
    Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet,
};
use mind_domain::{
    Error, LoginChallenge, Provider, Result, VerifiedIdentity, email, secret,
};
use oauth2::{
    AuthType, AuthUrl, AuthorizationCode, Client, ClientId, ClientSecret, CsrfToken,
    EndpointNotSet, EndpointSet, ExtraTokenFields, PkceCodeChallenge, PkceCodeVerifier,
    RedirectUrl, Scope, StandardRevocableToken, StandardTokenResponse, TokenUrl,
    basic::{
        BasicErrorResponse, BasicRevocationErrorResponse, BasicTokenIntrospectionResponse,
        BasicTokenType,
    },
    reqwest,
};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

const ISSUER: &str = "https://accounts.google.com";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const KEY_URL: &str = "https://www.googleapis.com/oauth2/v3/certs";

#[derive(Clone, Debug, Serialize, Deserialize)]
struct GoogleFields {
    id_token: String,
}

impl ExtraTokenFields for GoogleFields {}

type GoogleClient = Client<
    BasicErrorResponse,
    StandardTokenResponse<GoogleFields, BasicTokenType>,
    BasicTokenIntrospectionResponse,
    StandardRevocableToken,
    BasicRevocationErrorResponse,
    EndpointSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointSet,
>;

#[derive(Deserialize)]
struct Claims {
    sub: String,
    nonce: String,
    email: String,
    email_verified: bool,
    name: Option<String>,
    azp: Option<String>,
}

#[derive(Clone)]
pub struct Google {
    client: GoogleClient,
    audience: String,
    http: reqwest::Client,
    keys: Arc<Mutex<Option<(Instant, JwkSet)>>>,
}

impl Google {
    pub fn new(origin: &str, id: String, secret: String) -> anyhow::Result<Self> {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(12))
            .build()?;
        let client = Client::new(ClientId::new(id.clone()))
            .set_auth_uri(AuthUrl::new(AUTH_URL.into())?)
            .set_token_uri(TokenUrl::new(
                TOKEN_URL.into(),
            )?)
            .set_client_secret(ClientSecret::new(secret))
            .set_auth_type(AuthType::RequestBody)
            .set_redirect_uri(RedirectUrl::new(format!(
                "{origin}/auth/google/callback"
            ))?);

        Ok(Self {
            client,
            audience: id,
            http,
            keys: Default::default(),
        })
    }

    pub(crate) fn start(
        &self,
        invitation: String,
        return_to: String,
    ) -> (String, LoginChallenge) {
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let nonce = secret();
        let (url, csrf) = self
            .client
            .authorize_url(CsrfToken::new_random)
            .add_scope(Scope::new("openid".into()))
            .add_scope(Scope::new("email".into()))
            .add_scope(Scope::new("profile".into()))
            .set_pkce_challenge(challenge)
            .add_extra_param("nonce", &nonce)
            .url();

        (
            url.into(),
            LoginChallenge {
                state: csrf.secret().clone(),
                nonce,
                verifier: verifier.secret().clone(),
                invitation,
                return_to,
            },
        )
    }

    async fn key(&self, kid: &str) -> Result<DecodingKey> {
        let mut cached = self.keys.lock().await;

        if cached.as_ref().is_none_or(|(at, keys)| {
            at.elapsed() > Duration::from_secs(600) || keys.find(kid).is_none()
        }) {
            let keys = self
                .http
                .get(KEY_URL)
                .send()
                .await
                .map_err(Error::internal)?
                .error_for_status()
                .map_err(Error::internal)?
                .json::<JwkSet>()
                .await
                .map_err(Error::internal)?;

            *cached = Some((Instant::now(), keys));
        }

        let jwk = cached
            .as_ref()
            .and_then(|(_, keys)| keys.find(kid))
            .ok_or(Error::Unauthenticated)?;

        DecodingKey::from_jwk(jwk).map_err(Error::internal)
    }

    pub(crate) async fn verify(
        &self,
        code: String,
        challenge: &LoginChallenge,
    ) -> Result<VerifiedIdentity> {
        let response = self
            .client
            .exchange_code(AuthorizationCode::new(code))
            .set_pkce_verifier(PkceCodeVerifier::new(
                challenge.verifier.clone(),
            ))
            .request_async(&self.http)
            .await
            .map_err(|_| Error::Unauthenticated)?;
        let token = &response.extra_fields().id_token;
        let kid = decode_header(token)
            .map_err(|_| Error::Unauthenticated)?
            .kid
            .ok_or(Error::Unauthenticated)?;
        let key = self.key(&kid).await?;
        let mut validation = Validation::new(Algorithm::RS256);

        validation.set_audience(&[&self.audience]);
        validation.set_issuer(&[ISSUER, "accounts.google.com"]);
        validation.set_required_spec_claims(&["sub", "exp", "aud", "iss"]);

        let claims = decode::<Claims>(token, &key, &validation)
            .map_err(|_| Error::Unauthenticated)?
            .claims;

        if !claims.email_verified
            || claims.nonce != challenge.nonce
            || claims
                .azp
                .as_ref()
                .is_some_and(|azp| azp != &self.audience)
        {
            return Err(Error::Unauthenticated);
        }

        Ok(VerifiedIdentity {
            provider: Provider::Google,
            issuer: ISSUER.into(),
            subject: claims.sub,
            email: email(&claims.email)?,
            name: claims.name.unwrap_or(claims.email),
        })
    }
}

#[test]
fn google_request_binds_session_nonce_and_pkce() {
    let google = Google::new(
        "https://mind.example.org",
        "client-id".into(),
        "test-secret".into(),
    )
    .unwrap();
    let (redirect, challenge) = google.start(String::new(), "/".into());
    let url = url::Url::parse(&redirect).unwrap();
    let query: std::collections::HashMap<_, _> = url.query_pairs().collect();

    assert_eq!(
        url.origin().ascii_serialization(),
        ISSUER
    );
    assert_eq!(
        query["client_id"],
        "client-id"
    );
    assert_eq!(
        query["state"],
        challenge.state
    );
    assert_eq!(
        query["nonce"],
        challenge.nonce
    );
    assert_eq!(
        query["scope"],
        "openid email profile"
    );
    assert_eq!(
        query["code_challenge_method"],
        "S256"
    );
    assert_eq!(
        query["redirect_uri"],
        "https://mind.example.org/auth/google/callback"
    );
    assert!(!redirect.contains("test-secret"));
    assert!(!redirect.contains(&challenge.verifier));
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use aws_lc_rs::{
        rand::SystemRandom,
        rsa::{KeyPair, KeySize},
        signature::{KeyPair as _, RSA_PKCS1_SHA256},
    };
    use axum::{Form, Json, Router, routing::post};
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    use serde_json::{Value, json};
    use tokio::net::TcpListener;

    use super::*;

    fn signed(key: &KeyPair, claims: &Value) -> String {
        let header = json!({"alg": "RS256", "kid": "test-key"});
        let message = format!(
            "{}.{}",
            URL_SAFE_NO_PAD.encode(header.to_string()),
            URL_SAFE_NO_PAD.encode(claims.to_string()),
        );
        let mut signature = vec![0; key.public_modulus_len()];

        key.sign(
            &RSA_PKCS1_SHA256,
            &SystemRandom::new(),
            message.as_bytes(),
            &mut signature,
        )
        .unwrap();

        format!(
            "{message}.{}",
            URL_SAFE_NO_PAD.encode(signature)
        )
    }

    #[tokio::test]
    async fn exchange_requires_a_verified_identity_for_this_login() {
        let mut google = Google::new(
            "https://mind.example.org",
            "client-id".into(),
            "test-secret".into(),
        )
        .unwrap();
        let (_, challenge) = google.start(String::new(), "/".into());
        let key = KeyPair::generate(KeySize::Rsa2048).unwrap();
        let public = key.public_key();
        let keys = serde_json::from_value(json!({"keys": [{
            "kid": "test-key",
            "kty": "RSA",
            "alg": "RS256",
            "e": URL_SAFE_NO_PAD.encode(public.exponent().big_endian_without_leading_zero()),
            "n": URL_SAFE_NO_PAD.encode(public.modulus().big_endian_without_leading_zero()),
        }]})).unwrap();

        *google.keys.lock().await = Some((Instant::now(), keys));

        let verifier = challenge.verifier.clone();
        let exchange = move |Form(input): Form<HashMap<String, String>>| async move {
            assert_eq!(
                input["code_verifier"],
                verifier
            );
            assert_eq!(
                input["client_id"],
                "client-id"
            );
            assert_eq!(
                input["grant_type"],
                "authorization_code"
            );

            Json(json!({
                "access_token": "fixture",
                "token_type": "Bearer",
                "id_token": input["code"],
            }))
        };
        let routes = Router::new().route("/token", post(exchange));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let url = TokenUrl::new(format!(
            "http://{address}/token"
        ))
        .unwrap();
        let server = tokio::spawn(axum::serve(listener, routes).into_future());

        google.client = google.client.set_token_uri(url);

        let claims = json!({
            "iss": ISSUER,
            "aud": "client-id",
            "sub": "provider-id",
            "nonce": challenge.nonce,
            "email": "Person@Example.org",
            "email_verified": true,
            "exp": mind_domain::now() / 1000 + 300,
        });
        let identity = google
            .verify(
                signed(&key, &claims),
                &challenge,
            )
            .await
            .unwrap();

        assert_eq!(
            identity.subject,
            "provider-id"
        );
        assert_eq!(
            identity.email,
            "person@example.org"
        );

        for (field, invalid) in [
            (
                "iss",
                json!("https://example.org"),
            ),
            ("aud", json!("other-app")),
            ("azp", json!("other-app")),
            ("nonce", json!("other-login")),
            ("email_verified", json!(false)),
            ("exp", json!(0)),
        ] {
            let mut response = claims.clone();
            response[field] = invalid;

            assert!(
                matches!(
                    google
                        .verify(
                            signed(&key, &response),
                            &challenge
                        )
                        .await,
                    Err(Error::Unauthenticated)
                ),
                "unexpectedly accepted {field}"
            );
        }

        server.abort();
        let _ = server.await;
    }
}
