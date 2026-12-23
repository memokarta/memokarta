use std::collections::{HashMap, HashSet};

use axum::{
    Extension, Json,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use mind_domain::{Actor, Error, Session};
use mind_render::{
    BoardRenderInput, EmbeddedImage, MAX_EMBEDDED_IMAGE_BYTES, MAX_EMBEDDED_IMAGES,
    MAX_RENDER_DIM, MAX_RENDER_PLACEMENTS, MIN_RENDER_DIM, Theme, is_supported_raster_mime,
    render_board,
};
use serde::Deserialize;

use crate::{HttpError, Web};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RenderBoardRequest {
    #[serde(default)]
    placements: Vec<String>,
    #[serde(default)]
    tab_selections: HashMap<String, String>,
    theme: Option<String>,
    width: Option<u32>,
}

pub(crate) async fn board(
    State(web): State<Web>,
    session: Option<Extension<Session>>,
    Path(id): Path<String>,
    Json(request): Json<RenderBoardRequest>,
) -> Result<Response, HttpError> {
    let Extension(session) = session.ok_or(Error::Unauthenticated)?;
    let theme = Theme::parse(request.theme.as_deref())?;

    if let Some(w) = request.width
        && !(MIN_RENDER_DIM..=MAX_RENDER_DIM).contains(&w)
    {
        return Err(
            Error::Invalid("Use an image width between 240 and 2400 pixels").into(),
        );
    }

    if request.placements.len() > MAX_RENDER_PLACEMENTS {
        return Err(Error::Invalid("Too many selected items to render").into());
    }

    let actor = Actor::Human(session.user);
    let (board, previews) = web.app.canvas(&actor, &id).await?;

    let selection = if request.placements.is_empty() {
        None
    } else {
        Some(request.placements)
    };

    let candidate_item_ids: Option<HashSet<&str>> =
        selection.as_ref().and_then(|targets| {
            let items_by_id: HashMap<&str, &str> = board
                .items
                .iter()
                .map(|item| {
                    (
                        item.id.as_str(),
                        item.kind.as_str(),
                    )
                })
                .collect();
            let mut selected_places: HashSet<&str> = board
                .layout
                .placements
                .values()
                .filter(|place| {
                    targets
                        .iter()
                        .any(|target| place.id == *target || place.item_id == *target)
                })
                .map(|place| place.id.as_str())
                .collect();

            loop {
                let mut added = Vec::new();
                for place in board.layout.placements.values() {
                    if !selected_places.contains(place.id.as_str())
                        && !place.group_id.is_empty()
                        && selected_places.contains(place.group_id.as_str())
                    {
                        added.push(place.id.as_str());
                    }
                }
                if added.is_empty() {
                    break;
                }
                selected_places.extend(added);
            }

            // If a frame or column is selected, overlapping ungrouped cards may be included.
            let has_spatial_container = selected_places.iter().any(|place_id| {
                board
                    .layout
                    .placements
                    .get(*place_id)
                    .and_then(|place| items_by_id.get(place.item_id.as_str()))
                    .is_some_and(|kind| matches!(*kind, "frame" | "column"))
            });

            if has_spatial_container {
                None
            } else {
                Some(
                    selected_places
                        .iter()
                        .filter_map(|place_id| {
                            board
                                .layout
                                .placements
                                .get(*place_id)
                                .map(|place| place.item_id.as_str())
                        })
                        .collect(),
                )
            }
        });

    let mut images = HashMap::new();
    let mut remaining_bytes = MAX_EMBEDDED_IMAGE_BYTES;
    for item in &board.items {
        if images.len() >= MAX_EMBEDDED_IMAGES || remaining_bytes == 0 {
            break;
        }
        if let Some(ref allowed) = candidate_item_ids
            && !allowed.contains(item.id.as_str())
        {
            continue;
        }
        if item.kind != "image"
            || item.asset_id.is_empty()
            || images.contains_key(&item.asset_id)
        {
            continue;
        }
        let Ok((asset, data)) = web.app.download(&actor, &item.asset_id).await else {
            continue;
        };
        if !is_supported_raster_mime(&asset.media_type) || data.len() > remaining_bytes {
            continue;
        }
        remaining_bytes -= data.len();
        images.insert(
            item.asset_id.clone(),
            EmbeddedImage {
                media_type: asset.media_type,
                base64: STANDARD.encode(data),
            },
        );
    }

    let input = BoardRenderInput {
        board,
        previews,
        images,
        frame_id: None,
        selection,
        tab_selections: request.tab_selections,
        width: request.width,
        theme,
        show_diagnostics: false,
        include_warnings: false,
    };

    let output = tokio::task::spawn_blocking(move || render_board(input))
        .await
        .map_err(Error::internal)??;

    Ok((
        StatusCode::OK,
        [
            (
                header::CONTENT_TYPE,
                "image/png",
            ),
            (
                header::CACHE_CONTROL,
                "private, no-store",
            ),
        ],
        output.png,
    )
        .into_response())
}
