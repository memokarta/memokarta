mod admin;
mod boards;
mod connections;
mod convert;
mod workspaces;

use std::sync::Arc;

use connectrpc::{ConnectError, RequestContext};
use mind_application::App;
use mind_domain::{Error, Session};

mod proto {
    connectrpc::include_generated!();
}

pub fn routes(app: App) -> axum::Router {
    let router = connectrpc::Router::new()
        .add_service(Arc::new(admin::Admin(
            app.clone(),
        )))
        .add_service(Arc::new(
            connections::Connections(app.clone()),
        ))
        .add_service(Arc::new(
            workspaces::Workspaces(app.clone()),
        ))
        .add_service(Arc::new(boards::Boards(app)));

    axum::Router::new().fallback_service(router.into_axum_service())
}

fn session(ctx: &RequestContext) -> Result<&Session, ConnectError> {
    ctx.extensions()
        .get::<Session>()
        .ok_or_else(|| failure(Error::Unauthenticated))
}

fn failure(error: Error) -> ConnectError {
    let message = error.to_string();

    match error {
        Error::Unauthenticated => ConnectError::unauthenticated(message),
        Error::Forbidden | Error::InvitationRequired => {
            ConnectError::permission_denied(message)
        }
        Error::Invalid(_) | Error::Validation(_) | Error::InvalidInvitation => {
            ConnectError::invalid_argument(message)
        }
        Error::Conflict(_) => ConnectError::aborted(message),
        Error::NotFound => ConnectError::not_found(message),
        Error::Internal(source) => {
            tracing::error!(
                ?source,
                "Connect request failed"
            );

            ConnectError::internal(message)
        }
    }
}
