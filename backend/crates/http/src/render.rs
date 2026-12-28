use std::collections::{HashMap, HashSet};

use axum::{
    Extension, Json,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use mind_domain::{Actor, Error, Session};
use mind_render::{
    BoardRenderInput, EmbeddedImage, MAX_EMBEDDED_IMAGE_BYTES, MAX_EMBEDDED_IMAGES,
    MAX_RENDER_DIM, MAX_RENDER_PLACEMENTS, MIN_RENDER_DIM, Theme, board_image_asset_ids,
    is_supported_raster_mime, render_board,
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
    #[serde(default)]
    collection_members: HashMap<String, HashSet<String>>,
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
    let (mut board, previews) = web.app.canvas(&actor, &id).await?;

    if !request.collection_members.is_empty() {
        let places = &mut board.layout.placements;
        let mut hidden = HashSet::new();

        for place in places.values() {
            if let Some(visible) = request.collection_members.get(&place.group_id)
                && !visible.contains(&place.id)
            {
                hidden.insert(place.id.clone());
            }
        }

        places
            .retain(|id, place| !hidden.contains(id) && !hidden.contains(&place.group_id));
    }

    let selection = if request.placements.is_empty() {
        None
    } else {
        Some(request.placements)
    };

    let asset_ids = board_image_asset_ids(
        &board,
        None,
        selection.as_deref(),
        &request.tab_selections,
    )?;

    let mut images = HashMap::new();
    let mut remaining_bytes = MAX_EMBEDDED_IMAGE_BYTES;
    for asset_id in asset_ids {
        if images.len() >= MAX_EMBEDDED_IMAGES || remaining_bytes == 0 {
            tracing::warn!(
                board_id = %board.board.id,
                loaded = images.len(),
                remaining_bytes,
                "Embedded image budget reached while rendering board"
            );
            break;
        }
        let (asset, data) = match web.app.download(&actor, &asset_id).await {
            Ok(loaded) => loaded,
            Err(error) => {
                tracing::warn!(
                    ?error,
                    board_id = %board.board.id,
                    asset_id = %asset_id,
                    "Failed to download image asset for board render"
                );
                continue;
            }
        };
        if !is_supported_raster_mime(&asset.media_type) {
            tracing::warn!(
                board_id = %board.board.id,
                asset_id = %asset_id,
                media_type = %asset.media_type,
                "Skipping unsupported raster media type during board render"
            );
            continue;
        }
        if data.len() > remaining_bytes {
            tracing::warn!(
                board_id = %board.board.id,
                asset_id = %asset_id,
                size_bytes = data.len(),
                remaining_bytes,
                "Skipping image asset that exceeds remaining render byte budget"
            );
            continue;
        }
        remaining_bytes -= data.len();
        images.insert(
            asset_id,
            EmbeddedImage::new(
                asset.media_type,
                data.to_vec(),
            ),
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
