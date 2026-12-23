mod catalog;
mod changes;
mod events;
mod fetch;
mod handler;
mod render;
mod tools;
mod upload;

use axum::{
    Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{any, put},
};
use mind_application::App;
use mind_domain::{Actor, McpConnection};
use rmcp::transport::streamable_http_server::{
    StreamableHttpServerConfig, StreamableHttpService, session::never::NeverSessionManager,
};
use tower::ServiceExt;
use url::Url;

#[derive(Clone)]
struct Mind {
    app: App,
    connection: McpConnection,
    bearer: std::sync::Arc<str>,
}

impl Mind {
    fn actor(&self) -> Actor {
        Actor::Mcp(self.connection.clone())
    }

    fn allows(&self, scope: &str) -> bool {
        self.connection
            .scopes
            .iter()
            .any(|value| value == scope)
    }
}

pub fn routes(app: App) -> Router {
    Router::new()
        .route("/mcp", any(serve))
        .route(
            "/mcp/uploads/{token}",
            put(upload::put).layer(DefaultBodyLimit::max(
                mind_application::MAX_UPLOAD,
            )),
        )
        .with_state(app)
}

async fn serve(State(app): State<App>, request: Request) -> Response {
    let token = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .unwrap_or_default();

    let Ok(Actor::Mcp(connection)) = app.authenticate(token).await else {
        let metadata = format!(
            "Bearer resource_metadata=\"{}/.well-known/oauth-protected-resource/mcp\"",
            app.settings.origin,
        );

        return (
            StatusCode::UNAUTHORIZED,
            [
                (
                    header::WWW_AUTHENTICATE,
                    metadata,
                ),
                (
                    header::CACHE_CONTROL,
                    "no-store".into(),
                ),
            ],
        )
            .into_response();
    };

    let origin = &app.settings.origin;
    let url = Url::parse(origin).expect("validated application origin");
    let config = StreamableHttpServerConfig::default()
        .with_allowed_hosts([url.host_str().expect("application hostname")])
        .with_allowed_origins([origin.clone()])
        .with_legacy_session_mode(false)
        .with_max_request_body_bytes(24 * 1024 * 1024);
    let mind = Mind {
        app,
        connection,
        bearer: token.into(),
    };
    let service = StreamableHttpService::<_, NeverSessionManager>::new(
        move || Ok(mind.clone()),
        Default::default(),
        config,
    );

    match service.oneshot(request).await {
        Ok(response) => {
            let mut response = response.into_response();

            response.headers_mut().insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("no-store"),
            );

            response
        }
        Err(never) => match never {},
    }
}
