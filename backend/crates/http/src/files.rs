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

pub(crate) async fn discard(
    State(web): State<Web>,
    session: Option<Extension<Session>>,
    Path(workspace): Path<String>,
    Json(ids): Json<Vec<String>>,
) -> Result<StatusCode, HttpError> {
    let Extension(session) = session.ok_or(Error::Unauthenticated)?;

    web.app
        .discard_uploads(
            &Actor::Human(session.user),
            &workspace,
            &ids,
        )
        .await?;

    Ok(StatusCode::NO_CONTENT)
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

    let video = asset.media_type.starts_with("video/");
    let disposition = if video || asset.media_type.starts_with("image/") {
        "inline".to_owned()
    } else {
        let filename: String =
            url::form_urlencoded::byte_serialize(asset.name.as_bytes()).collect();

        format!(
            "attachment; filename*=UTF-8''{}",
            filename.replace('+', "%20")
        )
    };

    let mut response_headers = HeaderMap::new();

    if video {
        response_headers.insert(
            header::ACCEPT_RANGES,
            header::HeaderValue::from_static("bytes"),
        );
    }

    let mut status = StatusCode::OK;
    let mut body = data;

    if video
        && !headers.contains_key(header::IF_RANGE)
        && let Some(range) = headers
            .get(header::RANGE)
            .and_then(|v| v.to_str().ok())
        && let Some(bytes) = video_range(range, body.len())
    {
        let size = body.len();

        if bytes.is_empty() {
            return Ok((
                StatusCode::RANGE_NOT_SATISFIABLE,
                [(
                    header::CONTENT_RANGE,
                    format!("bytes */{size}"),
                )],
            )
                .into_response());
        }

        let value = format!(
            "bytes {}-{}/{size}",
            bytes.start,
            bytes.end - 1
        );

        response_headers.insert(
            header::CONTENT_RANGE,
            value.parse().expect("numeric range"),
        );
        body = body.slice(bytes);
        status = StatusCode::PARTIAL_CONTENT;
    }

    Ok((
        status,
        response_headers,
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
        body,
    )
        .into_response())
}

fn video_range(header: &str, size: usize) -> Option<std::ops::Range<usize>> {
    let (start, end) = header.strip_prefix("bytes=")?.split_once('-')?;

    if start.is_empty() {
        return Some(size.saturating_sub(end.parse().ok()?)..size);
    }

    let start = start.parse::<usize>().ok()?;
    let end = if end.is_empty() {
        size
    } else {
        end.parse::<usize>()
            .ok()?
            .saturating_add(1)
            .min(size)
    };

    Some(start..end)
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
    fn video_ranges() {
        assert_eq!(
            video_range("bytes=3-5", 8),
            Some(3..6)
        );
        assert_eq!(
            video_range("bytes=6-", 8),
            Some(6..8)
        );
        assert_eq!(
            video_range("bytes=-3", 8),
            Some(5..8)
        );
        assert_eq!(
            video_range("bytes=0-999", 8),
            Some(0..8)
        );
        assert!(video_range("bytes=12-", 8).unwrap().is_empty());
        assert_eq!(
            video_range("bytes=1-2,4-5", 8),
            None
        );
    }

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
