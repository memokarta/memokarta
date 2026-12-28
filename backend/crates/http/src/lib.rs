mod limit;
mod oauth;
pub use oauth::public_routes;
mod live;
pub use live::Rooms;
mod auth;
mod files;
mod google;
mod render;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use axum_extra::extract::CookieJar;
use mind_application::App;
use mind_domain::Error;
use serde_json::json;

pub use google::Google;

use auth::session_token;
use limit::RateLimit;

#[derive(Clone)]
pub struct Web {
    pub app: App,
    pub google: Option<Google>,
    pub rooms: Rooms,
}

pub fn routes(web: Web, rpc: Router) -> Router {
    let auth_limit = RateLimit::new(30, 30);
    let download_limit = RateLimit::new(120, 120);
    let render_limit = RateLimit::new(60, 60);

    Router::new()
        .route("/health", get(health))
        .route(
            "/auth/consent",
            get(oauth::consent).post(oauth::decide),
        )
        .route(
            "/live/{id}",
            get(live::upgrade),
        )
        .route(
            "/files/{id}",
            post(files::upload).layer(DefaultBodyLimit::max(
                mind_application::MAX_UPLOAD,
            )),
        )
        .route(
            "/files/{id}/discard",
            post(files::discard),
        )
        .route(
            "/files/render/{id}",
            post(render::board)
                .layer(DefaultBodyLimit::max(
                    64 * 1024,
                ))
                .layer(middleware::from_fn_with_state(render_limit, limit::enforce)),
        )
        .route(
            "/files/{id}/content",
            get(files::download)
                .layer(middleware::from_fn_with_state(download_limit, limit::enforce)),
        )
        .route(
            "/auth/google",
            get(auth::google).layer(
                middleware::from_fn_with_state(
                    auth_limit.clone(),
                    limit::enforce,
                ),
            ),
        )
        .route(
            "/auth/google/callback",
            get(auth::callback)
                .layer(middleware::from_fn_with_state(auth_limit, limit::enforce)),
        )
        .route(
            "/auth/local",
            post(auth::local),
        )
        .route(
            "/auth/logout",
            post(auth::logout),
        )
        .with_state(web.clone())
        .nest(
            "/rpc",
            rpc.layer(DefaultBodyLimit::max(
                4 * 1024 * 1024,
            )),
        )
        .layer(middleware::from_fn_with_state(web, browser))
}

struct HttpError(Error);

impl From<Error> for HttpError {
    fn from(error: Error) -> Self {
        Self(error)
    }
}

impl IntoResponse for HttpError {
    fn into_response(self) -> Response {
        let status = match &self.0 {
            Error::Unauthenticated => StatusCode::UNAUTHORIZED,
            Error::Forbidden | Error::InvitationRequired => StatusCode::FORBIDDEN,
            Error::NotFound => StatusCode::NOT_FOUND,
            Error::Conflict(_) => StatusCode::CONFLICT,
            Error::Invalid(_) | Error::Validation(_) | Error::InvalidInvitation => {
                StatusCode::BAD_REQUEST
            }
            Error::Internal(error) => {
                tracing::error!(?error, "Request failed");

                StatusCode::INTERNAL_SERVER_ERROR
            }
        };

        (
            status,
            Json(json!({ "message": self.0.to_string() })),
        )
            .into_response()
    }
}

async fn health(State(web): State<Web>) -> Result<StatusCode, HttpError> {
    web.app.health().await?;

    Ok(StatusCode::OK)
}

async fn browser(
    State(web): State<Web>,
    jar: CookieJar,
    mut request: Request,
    next: Next,
) -> Result<Response, HttpError> {
    let origin = &web.app.settings.origin;
    let headers = request.headers();
    let received = headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok());

    if received.is_some_and(|value| value != origin)
        || (request.method() != Method::GET && received.is_none())
        || (headers.contains_key(header::UPGRADE) && received.is_none())
    {
        return Err(Error::Forbidden.into());
    }

    if request.uri().path() != "/health" {
        let host = headers
            .get(header::HOST)
            .and_then(|v| v.to_str().ok());

        if host != origin.split_once("://").map(|(_, host)| host) {
            return Err(Error::Forbidden.into());
        }
    }

    if let Some(token) = session_token(&web, &jar) {
        match web.app.session(&token).await {
            Ok(session) => {
                request.extensions_mut().insert(session);
            }
            Err(Error::Unauthenticated) => {}
            Err(error) => return Err(error.into()),
        }
    }

    let mut response = next.run(request).await;

    response
        .headers_mut()
        .entry(header::CACHE_CONTROL)
        .or_insert_with(|| header::HeaderValue::from_static("no-store"));

    Ok(response)
}
