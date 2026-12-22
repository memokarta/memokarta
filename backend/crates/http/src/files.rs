use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::header,
    response::{IntoResponse, Response},
};
use bytes::Bytes;
use mind_domain::{Actor, Error, Session};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{HttpError, Web};

#[derive(Deserialize)]
pub(crate) struct Upload {
    name: String,
}

pub(crate) async fn upload(
    State(web): State<Web>,
    session: Option<Extension<Session>>,
    Path(workspace): Path<String>,
    Query(query): Query<Upload>,
    data: Bytes,
) -> Result<Json<Value>, HttpError> {
    let Extension(session) = session.ok_or(Error::Unauthenticated)?;
    let asset = web
        .app
        .upload(
            &Actor::Human(session.user),
            &workspace,
            &query.name,
            data,
        )
        .await?;

    Ok(Json(json!({
        "id": asset.id,
        "type": asset.media_type,
        "name": asset.name,
        "size": asset.size,
    })))
}

#[derive(Deserialize)]
pub(crate) struct Access {
    share: Option<String>,
}

pub(crate) async fn download(
    State(web): State<Web>,
    session: Option<Extension<Session>>,
    Path(id): Path<String>,
    Query(query): Query<Access>,
) -> Result<Response, HttpError> {
    let (asset, data) = if let Some(token) = query.share {
        web.app.public_download(&token, &id).await?
    } else {
        let Extension(session) = session.ok_or(Error::Unauthenticated)?;

        web.app
            .download(
                &Actor::Human(session.user),
                &id,
            )
            .await?
    };

    let disposition = if asset.media_type.starts_with("image/") {
        "inline".to_owned()
    } else {
        let filename: String =
            url::form_urlencoded::byte_serialize(asset.name.as_bytes()).collect();

        format!(
            "attachment; filename*=UTF-8''{}",
            filename.replace('+', "%20")
        )
    };

    Ok((
        [
            (
                header::CONTENT_TYPE,
                asset.media_type,
            ),
            (
                header::CONTENT_DISPOSITION,
                disposition,
            ),
        ],
        data,
    )
        .into_response())
}
