use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::{HeaderMap, Method, StatusCode, header},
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
    method: Method,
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

    let size = asset.size as u64;
    let range = if method == Method::GET {
        match requested_range(&headers, &etag, size) {
            Ok(range) => range,
            Err(()) => {
                return Ok((
                    StatusCode::RANGE_NOT_SATISFIABLE,
                    [(
                        header::CONTENT_RANGE,
                        format!("bytes */{size}"),
                    )],
                )
                    .into_response());
            }
        }
    } else {
        None
    };

    let data = if method == Method::HEAD {
        Bytes::new()
    } else if let Some(part) = &range {
        web.app.blob_range(&asset, part.clone()).await?
    } else {
        web.app.blob(&asset).await?
    };

    // Older uploads predate audio and video detection. Never trust a file extension.
    let mime = if asset.media_type == "application/octet-stream" {
        if data.len() as u64 == size {
            mind_application::media_type(&data)
        } else {
            let prefix = web
                .app
                .blob_range(&asset, 0..size.min(65536))
                .await?;

            mind_application::media_type(&prefix)
        }
    } else {
        &asset.media_type
    };

    let disposition = if mime.starts_with("image/")
        || mime.starts_with("audio/")
        || mime.starts_with("video/")
    {
        "inline".to_owned()
    } else {
        let filename: String =
            url::form_urlencoded::byte_serialize(asset.name.as_bytes()).collect();

        format!(
            "attachment; filename*=UTF-8''{}",
            filename.replace('+', "%20")
        )
    };

    let mut response = (
        [
            (
                header::CONTENT_TYPE,
                mime.to_owned(),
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
            (
                header::ACCEPT_RANGES,
                "bytes".to_owned(),
            ),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                "nosniff".to_owned(),
            ),
            (
                header::CONTENT_LENGTH,
                range
                    .as_ref()
                    .map_or(size, |part| {
                        part.end - part.start
                    })
                    .to_string(),
            ),
        ],
        data,
    )
        .into_response();

    if let Some(part) = range {
        *response.status_mut() = StatusCode::PARTIAL_CONTENT;
        response.headers_mut().insert(
            header::CONTENT_RANGE,
            format!(
                "bytes {}-{}/{size}",
                part.start,
                part.end - 1
            )
            .parse()
            .unwrap(),
        );
    }

    Ok(response)
}

fn requested_range(
    headers: &HeaderMap,
    etag: &str,
    size: u64,
) -> Result<Option<std::ops::Range<u64>>, ()> {
    let Some(value) = headers.get(header::RANGE) else {
        return Ok(None);
    };
    let value = value.to_str().map_err(|_| ())?;

    if headers
        .get(header::IF_RANGE)
        .is_some_and(|tag| tag != etag)
        || !value.starts_with("bytes=")
        || value.contains(',')
    {
        return Ok(None);
    }

    if let Some(suffix) = value.strip_prefix("bytes=-")
        && suffix
            .parse::<u64>()
            .is_ok_and(|length| length >= size)
    {
        return Ok(Some(0..size));
    }

    let ranges = http_range_header::parse_range_header(value)
        .and_then(|parsed| parsed.validate(size))
        .map_err(|_| ())?;
    let part = ranges.first().ok_or(())?;

    Ok(Some(
        *part.start()..*part.end() + 1,
    ))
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
    fn ranges_handle_seeking_suffixes_and_stale_validators() {
        let mut headers = HeaderMap::new();

        for (request, expected) in [
            ("bytes=0-1", Ok(Some(0..2))),
            ("bytes=5-", Ok(Some(5..10))),
            ("bytes=-3", Ok(Some(7..10))),
            ("bytes=-20", Ok(Some(0..10))),
            ("bytes=2-12", Ok(Some(2..10))),
            ("bytes=10-", Err(())),
            ("bytes=5-3", Err(())),
            ("bytes=-0", Err(())),
            ("bytes=0-1,4-5", Ok(None)),
        ] {
            headers.insert(
                header::RANGE,
                request.parse().unwrap(),
            );
            assert_eq!(
                requested_range(&headers, "current", 10),
                expected
            );
        }

        headers.insert(
            header::RANGE,
            "bytes=0-1".parse().unwrap(),
        );
        headers.insert(
            header::IF_RANGE,
            "older".parse().unwrap(),
        );
        assert_eq!(
            requested_range(&headers, "current", 10),
            Ok(None)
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
