use std::collections::HashMap;

use mind_domain::{CollectionEntry, CollectionPreview, Error, Placement, Result};
use mind_render::{
    BoardRenderInput, EmbeddedImage, ItemRenderInput, MAX_EMBEDDED_IMAGE_BYTES,
    MAX_EMBEDDED_IMAGES, MAX_RENDER_DIM, MIN_RENDER_DIM, RenderOutput, Theme,
    board_image_asset_ids, is_supported_raster_mime, render_board, render_item,
};
use rmcp::schemars::{self, JsonSchema};
use serde::Deserialize;

use crate::Mind;

fn default_true() -> bool {
    true
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct RenderBoard {
    /// Board item UUID to render.
    board_id: String,
    /// Optional frame, column, or tab_view item UUID (or placement UUID) on this board to crop and focus onto.
    frame_id: Option<String>,
    /// Optional map of tab_view placement ID to active tab key. Unspecified tab views show their first tab.
    #[serde(default)]
    tab_selections: HashMap<String, String>,
    /// Optional output PNG width in pixels (240 to 2400, default 1280). Height scales to preserve aspect ratio.
    width: Option<u32>,
    /// Visual theme: "light" (default) or "dark".
    theme: Option<String>,
    /// Set true to overlay visual diagnostic markers (overlaps, frame overflows, clipping, backwards edges) onto the PNG. Leave false (default) for a clean, user-facing preview image.
    #[serde(default)]
    show_diagnostics: bool,
    /// Include layout_warnings and estimated_heights in the JSON metadata (default true). Set false for a clean preview response with only image and viewport metadata.
    #[serde(default = "default_true")]
    include_warnings: bool,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct RenderItem {
    /// Item UUID to render as a standalone card image.
    id: String,
    /// Optional board UUID to render using the item's placed width, height, and auto_height on that board.
    board_id: Option<String>,
    /// Optional placement UUID when the item is placed multiple times on board_id. Requires board_id.
    placement_id: Option<String>,
    /// Optional card width override in canvas pixels (24 to 2000).
    width: Option<f64>,
    /// Optional card height override in canvas pixels (24 to 2000).
    height: Option<f64>,
    /// Optional auto_height override for notes, records, and snapshots.
    auto_height: Option<bool>,
    /// Optional output PNG width in pixels (240 to 2400).
    output_width: Option<u32>,
    /// Visual theme: "light" (default) or "dark".
    theme: Option<String>,
}

impl Mind {
    async fn load_embedded_image(
        &self,
        asset_id: &str,
        remaining_bytes: &mut usize,
    ) -> Option<EmbeddedImage> {
        if asset_id.is_empty() || *remaining_bytes == 0 {
            return None;
        }
        let (asset, data) = match self.app.download(&self.actor(), asset_id).await {
            Ok(loaded) => loaded,
            Err(error) => {
                tracing::warn!(
                    ?error,
                    asset_id = %asset_id,
                    "Failed to download image asset for MCP render"
                );
                return None;
            }
        };
        if !is_supported_raster_mime(&asset.media_type) {
            tracing::warn!(
                asset_id = %asset_id,
                media_type = %asset.media_type,
                "Skipping unsupported raster media type during MCP render"
            );
            return None;
        }
        if data.len() > *remaining_bytes {
            tracing::warn!(
                asset_id = %asset_id,
                size_bytes = data.len(),
                remaining_bytes = *remaining_bytes,
                "Skipping image asset that exceeds remaining MCP render byte budget"
            );
            return None;
        }
        *remaining_bytes -= data.len();
        Some(EmbeddedImage::new(
            asset.media_type,
            data.to_vec(),
        ))
    }

    pub(crate) async fn render_board(&self, request: RenderBoard) -> Result<RenderOutput> {
        let theme = Theme::parse(request.theme.as_deref())?;
        if let Some(w) = request.width
            && !(MIN_RENDER_DIM..=MAX_RENDER_DIM).contains(&w)
        {
            return Err(Error::Invalid(
                "Use an image width between 240 and 2400 pixels",
            ));
        }

        let actor = self.actor();
        let (board, previews) = self
            .app
            .canvas(&actor, &request.board_id)
            .await?;

        let asset_ids = board_image_asset_ids(
            &board,
            request.frame_id.as_deref(),
            None,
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
                    "Embedded image budget reached while rendering board via MCP"
                );
                break;
            }
            if let Some(img) = self
                .load_embedded_image(
                    &asset_id,
                    &mut remaining_bytes,
                )
                .await
            {
                images.insert(asset_id, img);
            }
        }

        let input = BoardRenderInput {
            board,
            previews,
            images,
            frame_id: request.frame_id,
            selection: None,
            tab_selections: request.tab_selections,
            width: request.width,
            theme,
            show_diagnostics: request.show_diagnostics,
            include_warnings: request.include_warnings,
        };

        tokio::task::spawn_blocking(move || render_board(input))
            .await
            .map_err(Error::internal)?
    }

    pub(crate) async fn render_item(&self, request: RenderItem) -> Result<RenderOutput> {
        let theme = Theme::parse(request.theme.as_deref())?;
        if let Some(w) = request.output_width
            && !(MIN_RENDER_DIM..=MAX_RENDER_DIM).contains(&w)
        {
            return Err(Error::Invalid(
                "Use an image width between 240 and 2400 pixels",
            ));
        }
        for dim in [request.width, request.height]
            .into_iter()
            .flatten()
        {
            if !dim.is_finite() || !(24.0..=2000.0).contains(&dim) {
                return Err(Error::Invalid(
                    "Use card dimensions between 24 and 2000 pixels",
                ));
            }
        }
        if request.placement_id.is_some() && request.board_id.is_none() {
            return Err(Error::Invalid(
                "Supply board_id with placement_id",
            ));
        }

        let actor = self.actor();
        let (item, _) = self.app.inspect(&actor, &request.id).await?;
        let mut preview = None;
        let mut placement: Option<Placement> = None;

        if let Some(board_id) = request.board_id.as_deref() {
            let (board, mut previews) = self.app.canvas(&actor, board_id).await?;
            preview = previews.remove(&item.id);
            placement = if let Some(ref pid) = request.placement_id {
                let found = board
                    .layout
                    .placements
                    .get(pid)
                    .filter(|p| p.item_id == item.id)
                    .cloned()
                    .ok_or(Error::NotFound)?;
                Some(found)
            } else {
                board
                    .layout
                    .placements
                    .values()
                    .find(|p| p.item_id == item.id)
                    .cloned()
            };
        }

        if item.kind == "collection" && preview.is_none() {
            let (visible_items, _) = self.app.collection(&actor, &item.id).await?;
            let entries = visible_items
                .iter()
                .take(4)
                .map(|entry| CollectionEntry {
                    id: entry.id.clone(),
                    kind: entry.kind.clone(),
                    label: entry.content.title.clone(),
                    color: entry.content.color.clone(),
                })
                .collect();
            preview = Some(CollectionPreview {
                count: visible_items.len() as u32,
                entries,
            });
        }

        let mut remaining_bytes = MAX_EMBEDDED_IMAGE_BYTES;
        let image = if item.kind == "image" && !item.asset_id.is_empty() {
            self.load_embedded_image(
                &item.asset_id,
                &mut remaining_bytes,
            )
            .await
        } else {
            None
        };

        let width = request
            .width
            .or_else(|| placement.as_ref().map(|p| p.width));
        let height = request
            .height
            .or_else(|| placement.as_ref().map(|p| p.height));
        let auto_height = request
            .auto_height
            .or_else(|| placement.as_ref().map(|p| p.auto_height))
            .unwrap_or(false);

        let input = ItemRenderInput {
            item,
            preview,
            image,
            width,
            height,
            auto_height,
            output_width: request.output_width,
            theme,
        };

        tokio::task::spawn_blocking(move || render_item(input))
            .await
            .map_err(Error::internal)?
    }
}
