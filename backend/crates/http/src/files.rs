use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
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

const CACHE_CONTROL: &str = "private, no-cache";

pub(crate) async fn download(
    State(web): State<Web>,
    session: Option<Extension<Session>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<Access>,
) -> Result<Response, HttpError> {
    let asset = if let Some(token) = query.share {
        web.app.shared_asset(&token, &id).await?
    } else {
        let Extension(session) = session.ok_or(Error::Unauthenticated)?;

        web.app
            .asset(
                &Actor::Human(session.user),
                &id,
            )
            .await?
    };

    let etag = format!("\"{}\"", asset.id);

    if etag_matches(&headers, &etag) {
        return Ok((
            StatusCode::NOT_MODIFIED,
            [
                (header::ETAG, etag),
                (
                    header::CACHE_CONTROL,
                    CACHE_CONTROL.to_owned(),
                ),
            ],
        )
            .into_response());
    }

    let data = web.app.blob(&asset).await?;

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
            (header::ETAG, etag),
            (
                header::CACHE_CONTROL,
                CACHE_CONTROL.to_owned(),
            ),
        ],
        data,
    )
        .into_response())
}

fn etag_matches(headers: &HeaderMap, etag: &str) -> bool {
    headers
        .get_all(header::IF_NONE_MATCH)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .map(str::trim)
        .any(|candidate| {
            candidate == "*"
                || candidate == etag
                || candidate
                    .strip_prefix("W/")
                    .is_some_and(|weak| weak == etag)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn if_none_match_matches_exact_weak_list_and_wildcard() {
        let etag = "\"asset-123\"";

        let mut headers = HeaderMap::new();
        assert!(!etag_matches(&headers, etag));

        headers.insert(
            header::IF_NONE_MATCH,
            "\"asset-123\"".parse().unwrap(),
        );
        assert!(etag_matches(&headers, etag));

        headers.insert(
            header::IF_NONE_MATCH,
            "W/\"asset-123\"".parse().unwrap(),
        );
        assert!(etag_matches(&headers, etag));

        headers.insert(
            header::IF_NONE_MATCH,
            "\"other\", \"asset-123\"".parse().unwrap(),
        );
        assert!(etag_matches(&headers, etag));

        headers.insert(
            header::IF_NONE_MATCH,
            "*".parse().unwrap(),
        );
        assert!(etag_matches(&headers, etag));

        headers.insert(
            header::IF_NONE_MATCH,
            "\"different\"".parse().unwrap(),
        );
        assert!(!etag_matches(&headers, etag));
    }
}
