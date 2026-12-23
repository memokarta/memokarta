use axum::{
    Extension, Form, Json, Router,
    extract::{DefaultBodyLimit, Query, State},
    http::{StatusCode, header},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use mind_application::{ACCESS_SECONDS, App};
use mind_domain::{
    Authorization, Error, OAuthClient, Result as DomainResult, SCOPES, Session,
    check_scopes, id, label,
};
use oauth2::{PkceCodeChallenge, PkceCodeVerifier};
use serde::Deserialize;
use serde_json::{Value, json};
use url::{Host, Url};

use crate::{HttpError, Web, limit};

pub fn public_routes(app: App) -> Router {
    let register_limit = limit::RateLimit::new(20, 10);
    let token_limit = limit::RateLimit::new(40, 40);

    Router::new()
        .route(
            "/.well-known/oauth-protected-resource/mcp",
            get(protected),
        )
        .route(
            "/.well-known/oauth-protected-resource",
            get(protected),
        )
        .route(
            "/.well-known/oauth-authorization-server",
            get(discovery),
        )
        .route(
            "/oauth/register",
            post(register)
                .layer(middleware::from_fn_with_state(register_limit, limit::enforce)),
        )
        .route(
            "/oauth/token",
            post(exchange)
                .layer(middleware::from_fn_with_state(token_limit, limit::enforce)),
        )
        .layer(DefaultBodyLimit::max(
            32 * 1024,
        ))
        .with_state(app)
}

fn resource(app: &App) -> String {
    format!("{}/mcp", app.settings.origin)
}

async fn protected(State(app): State<App>) -> Json<Value> {
    Json(json!({
        "resource":resource(&app),
        "resource_name":"MemoKarta",
        "authorization_servers":[app.settings.origin],
        "scopes_supported":SCOPES,
        "bearer_methods_supported":["header"],
    }))
}

async fn discovery(State(app): State<App>) -> Json<Value> {
    let origin = &app.settings.origin;

    Json(json!({
        "issuer":origin,
        "authorization_endpoint":format!("{origin}/connect/authorize"),
        "registration_endpoint":format!("{origin}/oauth/register"),
        "token_endpoint":format!("{origin}/oauth/token"),
        "token_endpoint_auth_methods_supported":["none"],
        "grant_types_supported":["authorization_code","refresh_token"],
        "response_types_supported":["code"],
        "code_challenge_methods_supported":["S256"],
        "scopes_supported":SCOPES,
    }))
}

#[derive(Deserialize)]
struct Registration {
    client_name: Option<String>,
    redirect_uris: Vec<String>,
    token_endpoint_auth_method: Option<String>,
}

fn valid_redirect(value: &str) -> bool {
    let Ok(url) = Url::parse(value) else {
        return false;
    };

    let loopback = match url.host() {
        Some(Host::Ipv4(addr)) => addr.is_loopback(),
        Some(Host::Ipv6(addr)) => addr.is_loopback(),
        Some(Host::Domain("localhost")) => true,
        _ => false,
    };

    value.len() <= 2048
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && !url.query_pairs().any(|(name, _)| {
            matches!(
                name.as_ref(),
                "code" | "state" | "error"
            )
        })
        && (url.scheme() == "https" || (url.scheme() == "http" && loopback))
}

fn failure(reason: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({"error":reason})),
    )
        .into_response()
}

async fn register(State(app): State<App>, Json(input): Json<Registration>) -> Response {
    if input.redirect_uris.is_empty()
        || input.redirect_uris.len() > 8
        || !input
            .redirect_uris
            .iter()
            .all(|value| valid_redirect(value))
    {
        return failure("invalid_redirect_uri");
    }

    if input
        .token_endpoint_auth_method
        .is_some_and(|method| method != "none")
    {
        return failure("invalid_client_metadata");
    }

    let Ok(name) = label(
        input
            .client_name
            .as_deref()
            .unwrap_or("MCP client"),
    ) else {
        return failure("invalid_client_metadata");
    };
    let client = OAuthClient {
        id: id(),
        name,
        redirects: input.redirect_uris,
    };

    if let Err(error) = app.register_client(&client).await {
        return HttpError(error).into_response();
    }

    (
        StatusCode::CREATED,
        Json(json!({
            "client_id":client.id,
            "client_name":client.name,
            "redirect_uris":client.redirects,
            "token_endpoint_auth_method":"none",
            "grant_types":["authorization_code","refresh_token"],
            "response_types":["code"],
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
pub(crate) struct Request {
    client_id: String,
    redirect_uri: String,
    resource: String,
    response_type: String,
    code_challenge_method: String,
    code_challenge: String,
    state: Option<String>,
    scope: Option<String>,
}

impl Request {
    fn scopes(&self) -> DomainResult<Vec<String>> {
        let scopes = self
            .scope
            .as_deref()
            .unwrap_or("knowledge:read")
            .split_ascii_whitespace()
            .map(String::from)
            .collect::<Vec<_>>();

        check_scopes(&scopes)?;

        Ok(scopes)
    }

    async fn validate(&self, app: &App) -> DomainResult<OAuthClient> {
        let client = app.client(&self.client_id).await?;

        if self.resource != resource(app)
            || self.response_type != "code"
            || self.code_challenge_method != "S256"
            || !URL_SAFE_NO_PAD
                .decode(&self.code_challenge)
                .is_ok_and(|bytes| bytes.len() == 32)
            || !client.redirects.contains(&self.redirect_uri)
            || self
                .state
                .as_ref()
                .is_some_and(|value| value.len() > 2048)
        {
            return Err(Error::Invalid(
                "Invalid OAuth request",
            ));
        }

        Ok(client)
    }
}

pub(crate) async fn consent(
    State(web): State<Web>,
    session: Option<Extension<Session>>,
    Query(query): Query<Request>,
) -> Result<Json<Value>, HttpError> {
    let Extension(_) = session.ok_or(Error::Unauthenticated)?;
    let client = query.validate(&web.app).await?;

    Ok(Json(json!({
        "name": client.name,
        "redirect":query.redirect_uri,
        "scopes":query.scopes()?,
    })))
}

#[derive(Deserialize)]
pub(crate) struct Decision {
    workspace: String,
    scopes: Vec<String>,
    approve: bool,
}

pub(crate) async fn decide(
    State(web): State<Web>,
    session: Option<Extension<Session>>,
    Query(query): Query<Request>,
    Json(decision): Json<Decision>,
) -> Result<Json<Value>, HttpError> {
    let Extension(session) = session.ok_or(Error::Unauthenticated)?;
    query.validate(&web.app).await?;

    let mut redirect = Url::parse(&query.redirect_uri).map_err(Error::internal)?;
    let allowed = query.scopes()?;

    if decision.approve {
        if decision
            .scopes
            .iter()
            .any(|scope| !allowed.contains(scope))
        {
            return Err(Error::Forbidden.into());
        }

        let auth = Authorization {
            client_id: query.client_id,
            redirect_uri: query.redirect_uri,
            challenge: query.code_challenge,
            workspace_id: decision.workspace,
            scopes: decision.scopes,
        };
        let code = web.app.approve(&session.user, &auth).await?;

        redirect
            .query_pairs_mut()
            .append_pair("code", &code);
    } else {
        redirect
            .query_pairs_mut()
            .append_pair("error", "access_denied");
    }

    if let Some(state) = query.state {
        redirect
            .query_pairs_mut()
            .append_pair("state", &state);
    }

    Ok(Json(
        json!({"redirect":redirect.as_str()}),
    ))
}

#[derive(Deserialize)]
struct TokenRequest {
    client_id: String,
    grant_type: String,
    resource: String,
    redirect_uri: Option<String>,
    code: Option<String>,
    code_verifier: Option<String>,
    refresh_token: Option<String>,
}

async fn exchange(State(app): State<App>, Form(input): Form<TokenRequest>) -> Response {
    if input.resource != resource(&app) {
        return failure("invalid_target");
    }

    let result = match input.grant_type.as_str() {
        "authorization_code" => {
            let (Some(redirect), Some(code), Some(verifier)) = (
                input.redirect_uri,
                input.code,
                input.code_verifier,
            ) else {
                return failure("invalid_request");
            };

            if !(43..=128).contains(&verifier.len())
                || !verifier
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-._~".contains(&c))
            {
                return failure("invalid_grant");
            }

            let challenge = PkceCodeChallenge::from_code_verifier_sha256(
                &PkceCodeVerifier::new(verifier),
            );

            app.redeem(
                &code,
                &input.client_id,
                &redirect,
                challenge.as_str(),
            )
            .await
        }
        "refresh_token" => {
            let Some(token) = input.refresh_token else {
                return failure("invalid_request");
            };

            app.refresh(&token, &input.client_id).await
        }
        _ => return failure("unsupported_grant_type"),
    };

    match result {
        Ok(pair) => (
            [
                (
                    header::CACHE_CONTROL,
                    "no-store",
                ),
                (header::PRAGMA, "no-cache"),
            ],
            Json(json!({
                "token_type":"Bearer",
                "access_token":pair.access,
                "refresh_token":pair.refresh,
                "scope":pair.scopes.join(" "),
                "expires_in":ACCESS_SECONDS,
            })),
        )
            .into_response(),
        Err(Error::Internal(error)) => HttpError(Error::Internal(error)).into_response(),
        Err(_) => failure("invalid_grant"),
    }
}

#[test]
fn redirect_policy() {
    assert!(valid_redirect(
        "http://127.0.0.1:4141/callback"
    ));
    assert!(valid_redirect(
        "https://client.example.org/oauth"
    ));
    assert!(!valid_redirect(
        "http://client.example.org/oauth"
    ));
    assert!(!valid_redirect(
        "https://user:pass@client.example.org/oauth"
    ));
    assert!(!valid_redirect(
        "https://client.example.org/oauth#fragment"
    ));
}
