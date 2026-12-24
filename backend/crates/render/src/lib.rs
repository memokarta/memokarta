mod diagnostics;
mod geometry;
mod raster;
mod sizing;
mod svg;
mod text;
mod theme;

pub use diagnostics::{BoardDiagnostics, LayoutWarning, analyze_board};
pub use geometry::{EdgeRoute, Rect, Side};
pub use raster::{
    BoardRenderInput, DEFAULT_BOARD_WIDTH, EmbeddedImage, ItemRenderInput,
    MAX_EMBEDDED_IMAGE_BYTES, MAX_EMBEDDED_IMAGES, MAX_RENDER_CONNECTIONS, MAX_RENDER_DIM,
    MAX_RENDER_PIXELS, MAX_RENDER_PLACEMENTS, MIN_RENDER_DIM, RenderOutput,
    board_image_asset_ids, is_supported_raster_mime, render_board, render_item,
};
pub use sizing::{
    default_width, dimensions, effective_rect, estimate_height, estimated_item_height,
};
pub use theme::Theme;
