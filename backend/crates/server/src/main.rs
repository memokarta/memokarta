mod config;

use std::net::SocketAddr;

use anyhow::Result;
use axum::{
    Router,
    extract::{Request, State},
    http::{HeaderValue, header},
    middleware::{self, Next},
    response::Response,
};
use mind_application::App;
use mind_http::Web;
use mind_persistence::{Blobs, Database};
use tokio::net::TcpListener;
use tower_http::services::{ServeDir, ServeFile};
use tracing_subscriber::EnvFilter;

use config::Config;

#[tokio::main]
async fn main() -> Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| "info,rmcp=warn".into()),
        )
        .init();

    let config = Config::from_env()?;
    let db = Database::connect(&config.database).await?;
    let storage = match std::env::var("MIND_S3_BUCKET") {
        Ok(bucket) if !bucket.is_empty() => Blobs::s3(&bucket)?,
        _ => {
            let root = std::env::var("MIND_ASSET_DIR").unwrap_or_else(|_| ".data".into());

            Blobs::filesystem(std::path::Path::new(&root))?
        }
    };
    let app = App::new(db, config.settings, storage);
    app.bootstrap_operators().await?;
    let web = Web {
        app: app.clone(),
        google: config.google,
        rooms: Default::default(),
    };
    let assets = ServeDir::new(&config.web_root).fallback(ServeFile::new(
        config.web_root.join("index.html"),
    ));
    let https = app.settings.origin.starts_with("https://");
    let routes = Router::new()
        .merge(mind_http::routes(
            web,
            mind_rpc::routes(app.clone()),
        ))
        .merge(mind_http::public_routes(
            app.clone(),
        ))
        .merge(mind_mcp::routes(app.clone()))
        .fallback_service(assets)
        .layer(middleware::from_fn_with_state(https, security_headers));
    let listener = TcpListener::bind(config.bind).await?;

    tracing::info!(address = %config.bind, origin = %app.settings.origin, "MemoKarta listening");

    axum::serve(
        listener,
        routes.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await?;

    Ok(())
}

async fn security_headers(
    State(https): State<bool>,
    request: Request,
    next: Next,
) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();

    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; \
             font-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'none'; \
             base-uri 'self'; form-action 'self'; object-src 'none'",
        ),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("same-origin"),
    );

    if https {
        headers.insert(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000; includeSubDomains"),
        );
    }

    response
}

async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};

        let mut term = signal(SignalKind::terminate()).expect("register SIGTERM handler");

        tokio::select! {
            _ = term.recv() => {}
            _ = tokio::signal::ctrl_c() => {}
        }
    }

    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}
