use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use bytes::Bytes;
use mind_application::App;
use mind_domain::Error;
use serde_json::json;

fn check_origin_headers(origin: &str, headers: &HeaderMap) -> Result<(), Error> {
    let expected_host = origin.split_once("://").map(|(_, host)| host);
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok());

    if host != expected_host {
        return Err(Error::Forbidden);
    }

    let received_origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());

    if received_origin.is_some_and(|value| value != origin) {
        return Err(Error::Forbidden);
    }

    Ok(())
}

fn error_response(error: Error) -> Response {
    let status = match &error {
        Error::Unauthenticated => StatusCode::UNAUTHORIZED,
        Error::Forbidden | Error::InvitationRequired => StatusCode::FORBIDDEN,
        Error::NotFound => StatusCode::NOT_FOUND,
        Error::Conflict(_) => StatusCode::CONFLICT,
        Error::Invalid(_) | Error::Validation(_) | Error::InvalidInvitation => {
            StatusCode::BAD_REQUEST
        }
        Error::Internal(source) => {
            tracing::error!(
                ?source,
                "Direct asset upload failed"
            );

            StatusCode::INTERNAL_SERVER_ERROR
        }
    };

    let mut response = (
        status,
        Json(json!({ "message": error.to_string() })),
    )
        .into_response();

    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store"),
    );

    response
}

pub(crate) async fn put(
    State(app): State<App>,
    headers: HeaderMap,
    Path(token): Path<String>,
    data: Bytes,
) -> Response {
    if let Err(error) = check_origin_headers(&app.settings.origin, &headers) {
        return error_response(error);
    }

    match app.complete_asset_upload(&token, data).await {
        Ok(asset) => {
            let mut response = Json(json!({
                "asset_id": asset.id,
                "media_type": asset.media_type,
                "name": asset.name,
                "size": asset.size,
                "uri": format!("mind://asset/{}", asset.id),
            }))
            .into_response();

            response.headers_mut().insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-store"),
            );

            response
        }
        Err(error) => error_response(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn validate(origin: &str, host: Option<&str>, req_origin: Option<&str>) -> bool {
        let mut headers = HeaderMap::new();

        if let Some(host) = host {
            headers.insert(
                header::HOST,
                HeaderValue::from_str(host).unwrap(),
            );
        }

        if let Some(req_origin) = req_origin {
            headers.insert(
                header::ORIGIN,
                HeaderValue::from_str(req_origin).unwrap(),
            );
        }

        check_origin_headers(origin, &headers).is_ok()
    }

    #[test]
    fn header_policy_allows_cli_puts_and_blocks_wrong_host_or_origin() {
        assert!(validate(
            "https://memokarta.com",
            Some("memokarta.com"),
            None
        ));
        assert!(validate(
            "https://memokarta.com",
            Some("memokarta.com"),
            Some("https://memokarta.com")
        ));
        assert!(validate(
            "http://127.0.0.1:8080",
            Some("127.0.0.1:8080"),
            None
        ));
        assert!(!validate(
            "https://memokarta.com",
            None,
            None
        ));
        assert!(!validate(
            "https://memokarta.com",
            Some("evil.example"),
            None
        ));
        assert!(!validate(
            "https://memokarta.com",
            Some("memokarta.com"),
            Some("https://evil.example")
        ));
    }
}
