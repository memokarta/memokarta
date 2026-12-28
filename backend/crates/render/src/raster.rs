use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{Arc, LazyLock},
};

use mind_domain::{Board, CollectionPreview, Connection, Error, Item, Placement, Result};
use resvg::{
    tiny_skia::{Pixmap, Transform},
    usvg::{
        FontdbResolver, ImageHrefResolver, ImageKind, Options, Resolvers, Tree,
        fontdb::Database,
    },
};
use serde_json::{Value, json};

use crate::{
    diagnostics::analyze_board,
    geometry::{
        EdgeRoute, Rect, cover_port_offsets, default_layer, is_container, route_edge,
    },
    sizing::{default_width, effective_rect, estimate_height},
    svg::SvgWriter,
    theme::Theme,
};

pub const DEFAULT_BOARD_WIDTH: u32 = 1280;
pub const MIN_RENDER_DIM: u32 = 240;
pub const MAX_RENDER_DIM: u32 = 2400;
pub const MAX_RENDER_PIXELS: u64 = 4_000_000;
pub const MAX_RENDER_PLACEMENTS: usize = 500;
pub const MAX_RENDER_CONNECTIONS: usize = 1000;
pub const MAX_EMBEDDED_IMAGES: usize = 128;
pub const MAX_EMBEDDED_IMAGE_BYTES: usize = 64 * 1024 * 1024;
const VIEWPORT_PADDING: f64 = 48.0;
const SELECTION_PADDING: f64 = 32.0;

static FONTS: LazyLock<FontdbResolver> = LazyLock::new(|| {
    FontdbResolver::new(|| {
        let mut db = Database::new();
        db.load_font_data(include_bytes!("../assets/NotoSans-Regular.ttf").to_vec());
        db.load_font_data(include_bytes!("../assets/NotoSans-Bold.ttf").to_vec());
        db.load_font_data(include_bytes!("../assets/NotoSansMono-Regular.ttf").to_vec());
        db.set_sans_serif_family("Noto Sans");
        db.set_monospace_family("Noto Sans Mono");
        db
    })
});

#[derive(Clone)]
pub struct EmbeddedImage {
    pub media_type: String,
    pub data: Arc<Vec<u8>>,
}

impl EmbeddedImage {
    pub fn new(media_type: impl Into<String>, data: Vec<u8>) -> Self {
        Self {
            media_type: media_type.into(),
            data: Arc::new(data),
        }
    }
}

pub struct BoardRenderInput {
    pub board: Board,
    pub previews: BTreeMap<String, CollectionPreview>,
    pub images: HashMap<String, EmbeddedImage>,
    pub frame_id: Option<String>,
    pub selection: Option<Vec<String>>,
    pub tab_selections: HashMap<String, String>,
    pub width: Option<u32>,
    pub theme: Theme,
    pub show_diagnostics: bool,
    pub include_warnings: bool,
}

pub struct ItemRenderInput {
    pub item: Item,
    pub preview: Option<CollectionPreview>,
    pub image: Option<EmbeddedImage>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub auto_height: bool,
    pub output_width: Option<u32>,
    pub theme: Theme,
}

pub struct RenderOutput {
    pub png: Vec<u8>,
    pub metadata: Value,
}

fn normalize_mime(mime: &str) -> String {
    mime.split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

pub fn is_supported_raster_mime(mime: &str) -> bool {
    matches!(
        normalize_mime(mime).as_str(),
        "image/png" | "image/jpeg" | "image/jpg" | "image/webp" | "image/gif"
    )
}

fn image_kind_for(img: &EmbeddedImage) -> Option<ImageKind> {
    match normalize_mime(&img.media_type).as_str() {
        "image/png" => Some(ImageKind::PNG(Arc::clone(
            &img.data,
        ))),
        "image/jpeg" | "image/jpg" => Some(ImageKind::JPEG(Arc::clone(
            &img.data,
        ))),
        "image/webp" => Some(ImageKind::WEBP(Arc::clone(
            &img.data,
        ))),
        "image/gif" => Some(ImageKind::GIF(Arc::clone(
            &img.data,
        ))),
        _ => None,
    }
}

fn active_tab_for<'a>(
    place: &'a Placement,
    selections: &'a HashMap<String, String>,
) -> &'a str {
    if let Some(selected) = selections.get(&place.id)
        && place.tabs.iter().any(|tab| tab.id == *selected)
    {
        return selected.as_str();
    }
    place
        .tabs
        .first()
        .map(|tab| tab.id.as_str())
        .unwrap_or("")
}

fn compute_pixel_size(
    viewport: Rect,
    requested_width: Option<u32>,
    max_scale: f64,
) -> (u32, u32, f64) {
    let vw = viewport.width.max(1.0);
    let vh = viewport.height.max(1.0);

    let desired_w = requested_width
        .unwrap_or(DEFAULT_BOARD_WIDTH)
        .clamp(MIN_RENDER_DIM, MAX_RENDER_DIM) as f64;
    let mut scale = (desired_w / vw).min(max_scale);

    if requested_width.is_some() {
        scale = (desired_w / vw).min(3.0);
    }

    let mut px_w = (vw * scale).round().max(1.0);
    let mut px_h = (vh * scale).round().max(1.0);

    if px_w > MAX_RENDER_DIM as f64 {
        let ratio = MAX_RENDER_DIM as f64 / px_w;
        px_w *= ratio;
        px_h *= ratio;
        scale *= ratio;
    }
    if px_h > MAX_RENDER_DIM as f64 {
        let ratio = MAX_RENDER_DIM as f64 / px_h;
        px_w *= ratio;
        px_h *= ratio;
        scale *= ratio;
    }
    let pixels = px_w * px_h;
    if pixels > MAX_RENDER_PIXELS as f64 {
        let ratio = (MAX_RENDER_PIXELS as f64 / pixels).sqrt();
        px_w *= ratio;
        px_h *= ratio;
        scale *= ratio;
    }

    (
        (px_w.round() as u32).clamp(1, MAX_RENDER_DIM),
        (px_h.round() as u32).clamp(1, MAX_RENDER_DIM),
        scale,
    )
}

fn rasterize_svg(
    svg: &str,
    width: u32,
    height: u32,
    images: HashMap<String, EmbeddedImage>,
) -> Result<Vec<u8>> {
    let options = Options {
        font_family: "Noto Sans".into(),
        font_size: 14.0,
        ..Options::default()
    };

    // Security: strictly forbid filesystem image reads and nested SVG decoding.
    let image_href = ImageHrefResolver {
        resolve_data: Box::new(|_, _, _, _| None),
        resolve_string: Box::new(move |href, _, _| {
            let key = href.strip_prefix("asset:")?;
            let img = images.get(key)?;
            image_kind_for(img)
        }),
    };
    let resolvers = Resolvers { image_href, font: &*FONTS };

    let tree = Tree::from_str(svg, &options, &resolvers).map_err(Error::internal)?;
    let mut pixmap = Pixmap::new(width, height)
        .ok_or_else(|| Error::Invalid("Rendered image dimensions are out of bounds"))?;

    let tree_size = tree.size();
    let sx = width as f32 / tree_size.width().max(1.0);
    let sy = height as f32 / tree_size.height().max(1.0);
    resvg::render(
        &tree,
        Transform::from_scale(sx, sy),
        &mut pixmap.as_mut(),
    );

    pixmap.encode_png().map_err(Error::internal)
}

fn compute_board_viewport<'a>(
    visible_places: &[&'a Placement],
    items: &HashMap<&str, &Item>,
    rects: &HashMap<&str, Rect>,
    frame_id: Option<&str>,
) -> Result<(Rect, Option<&'a Placement>)> {
    if let Some(target_frame) = frame_id {
        let frame = visible_places
            .iter()
            .copied()
            .find(|place| place.item_id == target_frame || place.id == target_frame)
            .ok_or(Error::NotFound)?;
        let f_rect = rects[frame.id.as_str()];

        let mut min_x = f_rect.x;
        let mut min_y = f_rect.y;
        let mut max_x = f_rect.right();
        let mut max_y = f_rect.bottom();

        // Include grouped children and any overlapping card so overflows remain visible.
        for place in visible_places {
            let r = rects[place.id.as_str()];
            let (ox, oy) = f_rect.intersection_dims(r);
            if place.group_id == frame.id
                || (ox > 4.0
                    && oy > 4.0
                    && place.id != frame.id
                    && !is_container(&items[place.item_id.as_str()].kind))
            {
                min_x = min_x.min(r.x);
                min_y = min_y.min(r.y);
                max_x = max_x.max(r.right());
                max_y = max_y.max(r.bottom());
            }
        }

        let viewport = Rect {
            x: min_x - VIEWPORT_PADDING,
            y: min_y - VIEWPORT_PADDING,
            width: (max_x - min_x + VIEWPORT_PADDING * 2.0).max(160.0),
            height: (max_y - min_y + VIEWPORT_PADDING * 2.0).max(120.0),
        };
        return Ok((viewport, Some(frame)));
    }

    if visible_places.is_empty() {
        return Ok((
            Rect {
                x: 0.0,
                y: 0.0,
                width: 640.0,
                height: 360.0,
            },
            None,
        ));
    }

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;

    for place in visible_places {
        let r = rects[place.id.as_str()];
        min_x = min_x.min(r.x);
        min_y = min_y.min(r.y);
        max_x = max_x.max(r.right());
        max_y = max_y.max(r.bottom());
    }

    Ok((
        Rect {
            x: min_x - VIEWPORT_PADDING,
            y: min_y - VIEWPORT_PADDING,
            width: (max_x - min_x + VIEWPORT_PADDING * 2.0).max(160.0),
            height: (max_y - min_y + VIEWPORT_PADDING * 2.0).max(120.0),
        },
        None,
    ))
}

fn expand_selection<'a>(
    visible_places: &[&'a Placement],
    items: &HashMap<&str, &Item>,
    rects: &HashMap<&str, Rect>,
    targets: &[String],
) -> Result<(Vec<&'a Placement>, Rect)> {
    let mut included: HashSet<&'a str> = visible_places
        .iter()
        .copied()
        .filter(|place| {
            targets
                .iter()
                .any(|id| place.id == *id || place.item_id == *id)
        })
        .map(|place| place.id.as_str())
        .collect();

    if included.is_empty() {
        return Err(Error::NotFound);
    }

    loop {
        let mut added = Vec::new();
        for &place in visible_places {
            if included.contains(place.id.as_str()) {
                continue;
            }
            if !place.group_id.is_empty() && included.contains(place.group_id.as_str()) {
                added.push(place.id.as_str());
                continue;
            }
            let item = items[place.item_id.as_str()];
            if is_container(&item.kind) {
                continue;
            }
            let r = rects[place.id.as_str()];
            let inside_selected_frame = visible_places.iter().any(|&container| {
                if !included.contains(container.id.as_str()) {
                    return false;
                }
                let kind = items[container.item_id.as_str()].kind.as_str();
                if !matches!(kind, "frame" | "column") {
                    return false;
                }
                let (ox, oy) = rects[container.id.as_str()].intersection_dims(r);
                ox > 4.0 && oy > 4.0
            });
            if inside_selected_frame {
                added.push(place.id.as_str());
            }
        }
        if added.is_empty() {
            break;
        }
        included.extend(added);
    }

    let selected_places: Vec<&'a Placement> = visible_places
        .iter()
        .copied()
        .filter(|place| included.contains(place.id.as_str()))
        .collect();

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for place in &selected_places {
        let r = rects[place.id.as_str()];
        min_x = min_x.min(r.x);
        min_y = min_y.min(r.y);
        max_x = max_x.max(r.right());
        max_y = max_y.max(r.bottom());
    }

    let viewport = Rect {
        x: min_x - SELECTION_PADDING,
        y: min_y - SELECTION_PADDING,
        width: (max_x - min_x + SELECTION_PADDING * 2.0).max(96.0),
        height: (max_y - min_y + SELECTION_PADDING * 2.0).max(96.0),
    };

    Ok((selected_places, viewport))
}

struct BoardScene<'a> {
    items: HashMap<&'a str, &'a Item>,
    active_tabs: HashMap<&'a str, &'a str>,
    hidden: HashSet<&'a str>,
    rects: HashMap<&'a str, Rect>,
    visible_places: Vec<&'a Placement>,
    viewport: Rect,
    focused_frame: Option<&'a Placement>,
    selection_mode: bool,
    truncated_placements: bool,
}

fn resolve_board_scene<'a>(
    board: &'a Board,
    frame_id: Option<&str>,
    selection: Option<&[String]>,
    tab_selections: &'a HashMap<String, String>,
) -> Result<BoardScene<'a>> {
    let items: HashMap<&str, &Item> = board
        .items
        .iter()
        .map(|item| (item.id.as_str(), item))
        .collect();

    let mut active_tabs: HashMap<&str, &str> = HashMap::new();
    for place in board.layout.placements.values() {
        if !place.tabs.is_empty() {
            active_tabs.insert(
                place.id.as_str(),
                active_tab_for(place, tab_selections),
            );
        }
    }

    let mut hidden: HashSet<&str> = HashSet::new();
    for place in board.layout.placements.values() {
        if !place.tab_id.is_empty()
            && active_tabs
                .get(place.group_id.as_str())
                .copied()
                != Some(place.tab_id.as_str())
        {
            hidden.insert(place.id.as_str());
        }
    }

    let mut visible_places: Vec<&Placement> = board
        .layout
        .placements
        .values()
        .filter(|place| {
            !hidden.contains(place.id.as_str())
                && items.contains_key(place.item_id.as_str())
        })
        .collect();

    let rects: HashMap<&str, Rect> = visible_places
        .iter()
        .map(|place| {
            let item = items[place.item_id.as_str()];
            (
                place.id.as_str(),
                effective_rect(place, item),
            )
        })
        .collect();

    let selection_mode = selection.is_some_and(|ids| !ids.is_empty());
    let (viewport, focused_frame) = if let Some(targets) = selection
        && !targets.is_empty()
    {
        let (picked, box_rect) = expand_selection(
            &visible_places,
            &items,
            &rects,
            targets,
        )?;
        visible_places = picked;
        (box_rect, None)
    } else {
        let (box_rect, focused) = compute_board_viewport(
            &visible_places,
            &items,
            &rects,
            frame_id,
        )?;
        visible_places.retain(|place| {
            let r = rects[place.id.as_str()];
            let (ox, oy) = box_rect.intersection_dims(r);
            ox > 0.0 && oy > 0.0
        });
        (box_rect, focused)
    };

    visible_places.sort_by(|a, b| {
        let la = if a.layer != 0 {
            a.layer
        } else {
            default_layer(&items[a.item_id.as_str()].kind)
        };
        let lb = if b.layer != 0 {
            b.layer
        } else {
            default_layer(&items[b.item_id.as_str()].kind)
        };
        la.cmp(&lb).then_with(|| a.id.cmp(&b.id))
    });

    let truncated_placements = visible_places.len() > MAX_RENDER_PLACEMENTS;
    visible_places.truncate(MAX_RENDER_PLACEMENTS);

    Ok(BoardScene {
        items,
        active_tabs,
        hidden,
        rects,
        visible_places,
        viewport,
        focused_frame,
        selection_mode,
        truncated_placements,
    })
}

pub fn board_image_asset_ids(
    board: &Board,
    frame_id: Option<&str>,
    selection: Option<&[String]>,
    tab_selections: &HashMap<String, String>,
) -> Result<Vec<String>> {
    let scene = resolve_board_scene(
        board,
        frame_id,
        selection,
        tab_selections,
    )?;
    let mut seen = HashSet::new();
    let mut asset_ids = Vec::new();
    for place in &scene.visible_places {
        let item = scene.items[place.item_id.as_str()];
        if item.kind == "image"
            && !item.asset_id.is_empty()
            && seen.insert(item.asset_id.as_str())
        {
            asset_ids.push(item.asset_id.clone());
        }
    }
    Ok(asset_ids)
}

pub fn render_board(input: BoardRenderInput) -> Result<RenderOutput> {
    let BoardRenderInput {
        board,
        previews,
        images,
        frame_id,
        selection,
        tab_selections,
        width,
        theme,
        show_diagnostics,
        include_warnings,
    } = input;

    let palette = theme.palette();
    let diagnostics = if show_diagnostics || include_warnings {
        Some(analyze_board(&board))
    } else {
        None
    };

    let BoardScene {
        items,
        active_tabs,
        hidden,
        rects,
        visible_places,
        viewport,
        focused_frame,
        selection_mode,
        truncated_placements,
    } = resolve_board_scene(
        &board,
        frame_id.as_deref(),
        selection.as_deref(),
        &tab_selections,
    )?;

    let rendered_ids: HashSet<&str> = visible_places
        .iter()
        .map(|p| p.id.as_str())
        .collect();

    let mut visible_edges: Vec<&Connection> = board
        .layout
        .connections
        .values()
        .filter(|edge| {
            let endpoints = if selection_mode {
                rendered_ids.contains(edge.source.as_str())
                    && rendered_ids.contains(edge.target.as_str())
            } else {
                rendered_ids.contains(edge.source.as_str())
                    || rendered_ids.contains(edge.target.as_str())
            };
            !hidden.contains(edge.source.as_str())
                && !hidden.contains(edge.target.as_str())
                && endpoints
                && rects.contains_key(edge.source.as_str())
                && rects.contains_key(edge.target.as_str())
        })
        .collect();
    visible_edges.truncate(MAX_RENDER_CONNECTIONS);

    let cover_offsets = cover_port_offsets(
        &rects,
        &items,
        &board.layout.placements,
        &visible_edges,
    );

    let effective_width = width.or_else(|| {
        selection_mode.then(|| {
            ((viewport.width * 2.0).round() as u32).clamp(MIN_RENDER_DIM, MAX_RENDER_DIM)
        })
    });
    let (pixel_w, pixel_h, scale) = compute_pixel_size(viewport, effective_width, 2.0);
    let mut writer = SvgWriter::new(palette);

    if visible_places.is_empty() {
        writer.draw_text(
            viewport.center_x(),
            viewport.center_y(),
            "Empty board",
            16.0,
            palette.subtle,
            "500",
            1.0,
            false,
            "middle",
        );
    } else {
        // 1. Background containers (layer < 0)
        for place in &visible_places {
            let item = items[place.item_id.as_str()];
            let layer = if place.layer != 0 {
                place.layer
            } else {
                default_layer(&item.kind)
            };
            if layer < 0 {
                let image_key = images
                    .get(&item.asset_id)
                    .filter(|img| image_kind_for(img).is_some())
                    .map(|_| item.asset_id.as_str());
                writer.draw_card(
                    rects[place.id.as_str()],
                    place,
                    item,
                    previews.get(&item.id),
                    image_key,
                    active_tabs.get(place.id.as_str()).copied(),
                );
            }
        }

        // 2. Edges
        let routed_edges: Vec<(&Connection, EdgeRoute)> = visible_edges
            .iter()
            .filter_map(|&edge| {
                let s_place = board.layout.placements.get(&edge.source)?;
                let t_place = board.layout.placements.get(&edge.target)?;
                let s_item = items.get(s_place.item_id.as_str())?;
                let t_item = items.get(t_place.item_id.as_str())?;
                let route = route_edge(
                    rects[edge.source.as_str()],
                    rects[edge.target.as_str()],
                    s_item,
                    t_item,
                    edge,
                    &cover_offsets,
                );
                Some((edge, route))
            })
            .collect();

        for &(edge, route) in &routed_edges {
            writer.draw_edge(edge, route);
        }

        // 3. Foreground cards (layer >= 0)
        for place in &visible_places {
            let item = items[place.item_id.as_str()];
            let layer = if place.layer != 0 {
                place.layer
            } else {
                default_layer(&item.kind)
            };
            if layer >= 0 {
                let image_key = images
                    .get(&item.asset_id)
                    .filter(|img| image_kind_for(img).is_some())
                    .map(|_| item.asset_id.as_str());
                writer.draw_card(
                    rects[place.id.as_str()],
                    place,
                    item,
                    previews.get(&item.id),
                    image_key,
                    active_tabs.get(place.id.as_str()).copied(),
                );
            }
        }

        // 4. Edge labels on top so readers see exact label positions
        for &(edge, route) in &routed_edges {
            writer.draw_edge_label(edge, route);
        }

        if show_diagnostics && let Some(ref diagnostics) = diagnostics {
            writer.draw_diagnostics(diagnostics, &rects);
        }
    }

    let svg = writer.finish(
        viewport, pixel_w, pixel_h, scale,
    );
    let png = rasterize_svg(&svg, pixel_w, pixel_h, images)?;

    let mut metadata = json!({
        "board_id": board.board.id,
        "image_width": pixel_w,
        "image_height": pixel_h,
        "viewport": {
            "x": viewport.x.round(),
            "y": viewport.y.round(),
            "width": viewport.width.round(),
            "height": viewport.height.round(),
        },
        "rendered_placements": visible_places.len(),
        "rendered_connections": visible_edges.len(),
    });
    if let Some(frame) = focused_frame {
        metadata["frame_id"] = json!(frame.item_id);
        metadata["frame_placement_id"] = json!(frame.id);
    }
    if truncated_placements {
        metadata["truncated"] = json!(true);
    }
    if include_warnings && let Some(diagnostics) = diagnostics {
        let scoped_warnings: Vec<_> = if focused_frame.is_some() {
            diagnostics
                .warnings
                .into_iter()
                .filter(|w| {
                    w.placements.is_empty()
                        || w.placements
                            .iter()
                            .any(|id| rendered_ids.contains(id.as_str()))
                })
                .collect()
        } else {
            diagnostics.warnings
        };

        if !diagnostics.estimated_heights.is_empty() {
            metadata["estimated_heights"] = json!(diagnostics.estimated_heights);
        }
        if !scoped_warnings.is_empty() {
            metadata["layout_warnings"] = json!(scoped_warnings);
        }
    }

    Ok(RenderOutput { png, metadata })
}

pub fn render_item(input: ItemRenderInput) -> Result<RenderOutput> {
    let ItemRenderInput {
        item,
        preview,
        image,
        width,
        height,
        auto_height,
        output_width,
        theme,
    } = input;

    let palette = theme.palette();
    let card_w = width
        .unwrap_or_else(|| default_width(&item.kind, &item.content))
        .clamp(48.0, 2000.0);
    let estimated_h = estimate_height(
        &item.kind,
        &item.content,
        item.master.is_some(),
        card_w,
        auto_height
            && matches!(
                item.kind.as_str(),
                "record" | "note" | "derivative"
            ),
    )
    .ceil();
    let card_h = if auto_height
        && matches!(
            item.kind.as_str(),
            "record" | "note" | "derivative"
        ) {
        estimated_h
    } else {
        height
            .unwrap_or(estimated_h)
            .clamp(32.0, 2000.0)
    };
    let clipped = !auto_height && estimated_h > card_h + 24.0;

    let pad = 28.0;
    let rect = Rect {
        x: 0.0,
        y: 0.0,
        width: card_w,
        height: card_h,
    };
    let viewport = Rect {
        x: -pad,
        y: -pad,
        width: card_w + pad * 2.0,
        height: card_h + pad * 2.0,
    };
    let place = Placement {
        id: "preview".into(),
        item_id: item.id.clone(),
        x: 0.0,
        y: 0.0,
        width: card_w,
        height: card_h,
        auto_height,
        group_id: String::new(),
        tabs: Vec::new(),
        collection_layout: String::new(),
        collection_view: None,
        tab_id: String::new(),
        layer: default_layer(&item.kind),
    };

    let (pixel_w, pixel_h, scale) = compute_pixel_size(
        viewport,
        output_width
            .or_else(|| Some(((viewport.width * 2.0).round() as u32).clamp(360, 1200))),
        2.5,
    );

    let mut images = HashMap::new();
    let image_key = image
        .filter(|img| image_kind_for(img).is_some())
        .map(|img| {
            images.insert("item".to_string(), img);
            "item"
        });

    let mut writer = SvgWriter::new(palette);
    writer.draw_card(
        rect,
        &place,
        &item,
        preview.as_ref(),
        image_key,
        None,
    );
    let svg = writer.finish(
        viewport, pixel_w, pixel_h, scale,
    );
    let png = rasterize_svg(&svg, pixel_w, pixel_h, images)?;

    let metadata = json!({
        "item_id": item.id,
        "kind": item.kind,
        "card_width": card_w.round(),
        "card_height": card_h.round(),
        "estimated_height": estimated_h,
        "auto_height": auto_height,
        "clipped": clipped,
        "image_width": pixel_w,
        "image_height": pixel_h,
    });

    Ok(RenderOutput { png, metadata })
}

#[cfg(test)]
mod tests {
    use super::*;
    use mind_domain::{CardField, Content, Layout};

    fn sample_item(id: &str, kind: &str, content: Content) -> Item {
        Item {
            id: id.into(),
            workspace_id: "w".into(),
            parent: "b".into(),
            kind: kind.into(),
            content,
            author: "u".into(),
            asset_id: String::new(),
            visibility: "workspace".into(),
            readers: Vec::new(),
            version: 1,
            epoch: 1,
            updated_at: 0,
            references: Vec::new(),
            state: Vec::new(),
            note_count: 0,
            open_actions: 0,
            master: None,
        }
    }

    #[test]
    fn renders_board_with_frames_cards_edges_and_cyrillic_to_valid_png() -> Result<()> {
        let frame = sample_item(
            "f1",
            "frame",
            Content {
                title: "Архитектура / Architecture".into(),
                ..Default::default()
            },
        );
        let card1 = sample_item(
            "c1",
            "record",
            Content {
                title: "API Gateway".into(),
                text: "Routes incoming requests and enforces workspace scopes.".into(),
                fields: vec![
                    CardField {
                        name: "Status".into(),
                        kind: "status".into(),
                        value: "Approved".into(),
                        tone: "green".into(),
                        ..Default::default()
                    },
                    CardField {
                        name: "Version".into(),
                        kind: "badge".into(),
                        value: "v2.1".into(),
                        tone: "blue".into(),
                        ..Default::default()
                    },
                ],
                ..Default::default()
            },
        );
        let card2 = sample_item(
            "c2",
            "note",
            Content {
                title: "Заметка".into(),
                text: "Проверка кириллицы & <XML> escaping \"quotes\"".into(),
                ..Default::default()
            },
        );

        let mut layout = Layout::default();
        layout.placements.insert(
            "pf1".into(),
            Placement {
                id: "pf1".into(),
                item_id: "f1".into(),
                x: 0.0,
                y: 0.0,
                width: 820.0,
                height: 360.0,
                auto_height: false,
                group_id: String::new(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: -1,
            },
        );
        layout.placements.insert(
            "pc1".into(),
            Placement {
                id: "pc1".into(),
                item_id: "c1".into(),
                x: 24.0,
                y: 64.0,
                width: 320.0,
                height: 210.0,
                auto_height: true,
                group_id: "pf1".into(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: 0,
            },
        );
        layout.placements.insert(
            "pc2".into(),
            Placement {
                id: "pc2".into(),
                item_id: "c2".into(),
                x: 460.0,
                y: 64.0,
                width: 300.0,
                height: 180.0,
                auto_height: false,
                group_id: "pf1".into(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: 0,
            },
        );
        layout.connections.insert(
            "e1".into(),
            Connection {
                id: "e1".into(),
                source: "pc1".into(),
                target: "pc2".into(),
                label: "forwards".into(),
                semantic: true,
                source_offset: None,
                target_offset: None,
            },
        );

        let board = Board {
            board: sample_item(
                "b1",
                "board",
                Content {
                    title: "Test".into(),
                    ..Default::default()
                },
            ),
            items: vec![frame, card1, card2],
            ancestors: Vec::new(),
            layout,
            can_edit: true,
        };

        let out = render_board(BoardRenderInput {
            board,
            previews: BTreeMap::new(),
            images: HashMap::new(),
            frame_id: Some("f1".into()),
            selection: None,
            tab_selections: HashMap::new(),
            width: Some(1024),
            theme: Theme::Light,
            show_diagnostics: true,
            include_warnings: true,
        })?;

        // Valid PNG signature
        assert!(out.png.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert!(out.png.len() > 2_000);
        assert_eq!(
            out.metadata["rendered_placements"],
            3
        );
        assert_eq!(
            out.metadata["rendered_connections"],
            1
        );
        Ok(())
    }

    #[test]
    fn renders_standalone_item_to_valid_png() -> Result<()> {
        let mut props = HashMap::new();
        props.insert(
            "display".into(),
            "summary".into(),
        );
        props.insert(
            "summary".into(),
            "Concise finding for visual verification.".into(),
        );
        let doc = sample_item(
            "d1",
            "document",
            Content {
                title: "Architecture Summary".into(),
                properties: props,
                ..Default::default()
            },
        );
        let out = render_item(ItemRenderInput {
            item: doc,
            preview: None,
            image: None,
            width: None,
            height: None,
            auto_height: false,
            output_width: Some(640),
            theme: Theme::Dark,
        })?;
        assert!(out.png.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(out.metadata["clipped"], false);
        Ok(())
    }

    #[test]
    fn renders_composed_card_with_cited_fields_and_link_footer() -> Result<()> {
        let mut props = HashMap::new();
        props.insert(
            "source_label".into(),
            "MR !9 · d2dbd37".into(),
        );
        let card = sample_item(
            "c-links",
            "record",
            Content {
                title: "AccessPolicy v5".into(),
                text: "Маппинг accessPolicy в v5.".into(),
                url: "https://example.org/mr/9".into(),
                properties: props,
                fields: vec![
                    CardField {
                        name: "Статус".into(),
                        kind: "status".into(),
                        value: "Решено · 0 правок бэка".into(),
                        tone: "green".into(),
                        source_url: "https://example.org/mr/9".into(),
                        source_label: "MR !9 · d2dbd37".into(),
                        ..Default::default()
                    },
                    CardField {
                        name: "Фильтр 5 мин".into(),
                        kind: "code".into(),
                        value: "(duration - progress) >= 300s".into(),
                        source_url: "https://example.org/doc".into(),
                        source_label: "DOC-A-566 §3.2".into(),
                        ..Default::default()
                    },
                    CardField {
                        name: "MR !9".into(),
                        kind: "link".into(),
                        value: "https://example.org/mr/9".into(),
                        ..Default::default()
                    },
                    CardField {
                        name: "DOC-A-566".into(),
                        kind: "link".into(),
                        value: "https://example.org/doc".into(),
                        ..Default::default()
                    },
                ],
                ..Default::default()
            },
        );

        let out = render_item(ItemRenderInput {
            item: card,
            preview: None,
            image: None,
            width: Some(420.0),
            height: None,
            auto_height: true,
            output_width: Some(840),
            theme: Theme::Dark,
        })?;
        assert!(out.png.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert!(out.metadata["card_height"].as_f64().unwrap() >= 180.0);
        assert_eq!(out.metadata["clipped"], false);
        Ok(())
    }

    #[test]
    fn renders_selected_subset_with_internal_edges_and_theme_background() -> Result<()> {
        let make_board = || {
            let frame = sample_item(
                "f1",
                "frame",
                Content {
                    title: "Group".into(),
                    ..Default::default()
                },
            );
            let card1 = sample_item(
                "c1",
                "note",
                Content {
                    title: "First".into(),
                    text: "Alpha".into(),
                    ..Default::default()
                },
            );
            let card2 = sample_item(
                "c2",
                "note",
                Content {
                    title: "Second".into(),
                    text: "Beta".into(),
                    ..Default::default()
                },
            );
            let card3 = sample_item(
                "c3",
                "note",
                Content {
                    title: "Outside".into(),
                    text: "Gamma".into(),
                    ..Default::default()
                },
            );

            let mut layout = Layout::default();
            layout.placements.insert(
                "pf1".into(),
                Placement {
                    id: "pf1".into(),
                    item_id: "f1".into(),
                    x: 0.0,
                    y: 0.0,
                    width: 680.0,
                    height: 300.0,
                    auto_height: false,
                    group_id: String::new(),
                    tabs: Vec::new(),
                    collection_layout: String::new(),
                    collection_view: None,
                    tab_id: String::new(),
                    layer: -1,
                },
            );
            layout.placements.insert(
                "pc1".into(),
                Placement {
                    id: "pc1".into(),
                    item_id: "c1".into(),
                    x: 40.0,
                    y: 60.0,
                    width: 240.0,
                    height: 160.0,
                    auto_height: false,
                    group_id: "pf1".into(),
                    tabs: Vec::new(),
                    collection_layout: String::new(),
                    collection_view: None,
                    tab_id: String::new(),
                    layer: 0,
                },
            );
            layout.placements.insert(
                "pc2".into(),
                Placement {
                    id: "pc2".into(),
                    item_id: "c2".into(),
                    x: 380.0,
                    y: 60.0,
                    width: 240.0,
                    height: 160.0,
                    auto_height: false,
                    group_id: "pf1".into(),
                    tabs: Vec::new(),
                    collection_layout: String::new(),
                    collection_view: None,
                    tab_id: String::new(),
                    layer: 0,
                },
            );
            layout.placements.insert(
                "pc3".into(),
                Placement {
                    id: "pc3".into(),
                    item_id: "c3".into(),
                    x: 900.0,
                    y: 60.0,
                    width: 240.0,
                    height: 160.0,
                    auto_height: false,
                    group_id: String::new(),
                    tabs: Vec::new(),
                    collection_layout: String::new(),
                    collection_view: None,
                    tab_id: String::new(),
                    layer: 0,
                },
            );
            layout.connections.insert(
                "e1".into(),
                Connection {
                    id: "e1".into(),
                    source: "pc1".into(),
                    target: "pc2".into(),
                    label: "inside".into(),
                    semantic: true,
                    source_offset: None,
                    target_offset: None,
                },
            );
            layout.connections.insert(
                "e2".into(),
                Connection {
                    id: "e2".into(),
                    source: "pc2".into(),
                    target: "pc3".into(),
                    label: "outside".into(),
                    semantic: true,
                    source_offset: None,
                    target_offset: None,
                },
            );

            Board {
                board: sample_item(
                    "b1",
                    "board",
                    Content {
                        title: "Board".into(),
                        ..Default::default()
                    },
                ),
                items: vec![frame, card1, card2, card3],
                ancestors: Vec::new(),
                layout,
                can_edit: true,
            }
        };

        let light = render_board(BoardRenderInput {
            board: make_board(),
            previews: BTreeMap::new(),
            images: HashMap::new(),
            frame_id: None,
            selection: Some(vec![
                "pc1".into(),
                "pc2".into(),
            ]),
            tab_selections: HashMap::new(),
            width: None,
            theme: Theme::Light,
            show_diagnostics: false,
            include_warnings: false,
        })?;
        assert_eq!(
            light.metadata["rendered_placements"],
            2
        );
        assert_eq!(
            light.metadata["rendered_connections"],
            1
        );
        let light_px = Pixmap::decode_png(&light.png).unwrap();
        let corner_light = light_px.pixel(0, 0).unwrap();
        assert_eq!(
            (
                corner_light.red(),
                corner_light.green(),
                corner_light.blue(),
                corner_light.alpha(),
            ),
            (0xf7, 0xf7, 0xf5, 0xff),
        );

        let dark = render_board(BoardRenderInput {
            board: make_board(),
            previews: BTreeMap::new(),
            images: HashMap::new(),
            frame_id: None,
            selection: Some(vec![
                "pc1".into(),
                "pc2".into(),
            ]),
            tab_selections: HashMap::new(),
            width: None,
            theme: Theme::Dark,
            show_diagnostics: false,
            include_warnings: false,
        })?;
        assert_eq!(
            dark.metadata["rendered_placements"],
            2
        );
        assert_eq!(
            dark.metadata["rendered_connections"],
            1
        );
        let dark_px = Pixmap::decode_png(&dark.png).unwrap();
        let corner_dark = dark_px.pixel(0, 0).unwrap();
        assert_eq!(
            (
                corner_dark.red(),
                corner_dark.green(),
                corner_dark.blue(),
                corner_dark.alpha(),
            ),
            (0x19, 0x19, 0x1b, 0xff),
        );

        // Selecting a frame includes its children and internal edges, but excludes outside cards.
        let frame_out = render_board(BoardRenderInput {
            board: make_board(),
            previews: BTreeMap::new(),
            images: HashMap::new(),
            frame_id: None,
            selection: Some(vec!["pf1".into()]),
            tab_selections: HashMap::new(),
            width: None,
            theme: Theme::Light,
            show_diagnostics: false,
            include_warnings: false,
        })?;
        assert_eq!(
            frame_out.metadata["rendered_placements"],
            3
        );
        assert_eq!(
            frame_out.metadata["rendered_connections"],
            1
        );

        let missing = render_board(BoardRenderInput {
            board: make_board(),
            previews: BTreeMap::new(),
            images: HashMap::new(),
            frame_id: None,
            selection: Some(vec!["does-not-exist".into()]),
            tab_selections: HashMap::new(),
            width: None,
            theme: Theme::Light,
            show_diagnostics: false,
            include_warnings: false,
        });
        assert!(matches!(
            missing,
            Err(Error::NotFound)
        ));

        Ok(())
    }

    #[test]
    fn board_image_asset_ids_scopes_to_frame_selection_and_active_tabs() -> Result<()> {
        use mind_domain::PanelTab;

        let make_image = |id: &str, asset_id: &str| {
            let mut item = sample_item(
                id,
                "image",
                Content {
                    title: id.into(),
                    ..Default::default()
                },
            );
            item.asset_id = asset_id.into();
            item
        };

        let f1 = sample_item(
            "f1",
            "frame",
            Content::default(),
        );
        let f2 = sample_item(
            "f2",
            "frame",
            Content::default(),
        );
        let tv1 = sample_item(
            "tv1",
            "tab_view",
            Content::default(),
        );
        let img1 = make_image("img1", "asset-1");
        let img2 = make_image("img2", "asset-2");
        let img3 = make_image("img3", "asset-3");
        let img4 = make_image("img4", "asset-4");
        let img5 = make_image("img5", "asset-5");

        let mut layout = Layout::default();
        layout.placements.insert(
            "pf1".into(),
            Placement {
                id: "pf1".into(),
                item_id: "f1".into(),
                x: 0.0,
                y: 0.0,
                width: 400.0,
                height: 400.0,
                auto_height: false,
                group_id: String::new(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: -1,
            },
        );
        layout.placements.insert(
            "pimg1".into(),
            Placement {
                id: "pimg1".into(),
                item_id: "img1".into(),
                x: 20.0,
                y: 60.0,
                width: 160.0,
                height: 240.0,
                auto_height: false,
                group_id: "pf1".into(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: 0,
            },
        );
        layout.placements.insert(
            "pf2".into(),
            Placement {
                id: "pf2".into(),
                item_id: "f2".into(),
                x: 1000.0,
                y: 0.0,
                width: 500.0,
                height: 400.0,
                auto_height: false,
                group_id: String::new(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: -1,
            },
        );
        layout.placements.insert(
            "pimg2".into(),
            Placement {
                id: "pimg2".into(),
                item_id: "img2".into(),
                x: 1020.0,
                y: 60.0,
                width: 160.0,
                height: 240.0,
                auto_height: false,
                group_id: "pf2".into(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: 0,
            },
        );
        // Ungrouped image spatially inside frame 2
        layout.placements.insert(
            "pimg3".into(),
            Placement {
                id: "pimg3".into(),
                item_id: "img3".into(),
                x: 1220.0,
                y: 60.0,
                width: 160.0,
                height: 240.0,
                auto_height: false,
                group_id: String::new(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: 0,
            },
        );
        layout.placements.insert(
            "ptv1".into(),
            Placement {
                id: "ptv1".into(),
                item_id: "tv1".into(),
                x: 2000.0,
                y: 0.0,
                width: 400.0,
                height: 400.0,
                auto_height: false,
                group_id: String::new(),
                tabs: vec![
                    PanelTab {
                        id: "t1".into(),
                        label: "First".into(),
                    },
                    PanelTab {
                        id: "t2".into(),
                        label: "Second".into(),
                    },
                ],
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: -1,
            },
        );
        layout.placements.insert(
            "pimg4".into(),
            Placement {
                id: "pimg4".into(),
                item_id: "img4".into(),
                x: 2020.0,
                y: 80.0,
                width: 160.0,
                height: 240.0,
                auto_height: false,
                group_id: "ptv1".into(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: "t1".into(),
                layer: 0,
            },
        );
        layout.placements.insert(
            "pimg5".into(),
            Placement {
                id: "pimg5".into(),
                item_id: "img5".into(),
                x: 2020.0,
                y: 80.0,
                width: 160.0,
                height: 240.0,
                auto_height: false,
                group_id: "ptv1".into(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: "t2".into(),
                layer: 0,
            },
        );

        let board = Board {
            board: sample_item(
                "b1",
                "board",
                Content::default(),
            ),
            items: vec![f1, f2, tv1, img1, img2, img3, img4, img5],
            ancestors: Vec::new(),
            layout,
            can_edit: true,
        };

        let frame_assets = board_image_asset_ids(
            &board,
            Some("f2"),
            None,
            &HashMap::new(),
        )?;
        assert_eq!(
            frame_assets,
            vec!["asset-2".to_string(), "asset-3".to_string()]
        );

        let selected_frame_assets = board_image_asset_ids(
            &board,
            None,
            Some(&["pf2".to_string()]),
            &HashMap::new(),
        )?;
        assert_eq!(
            selected_frame_assets,
            vec!["asset-2".to_string(), "asset-3".to_string()]
        );

        let default_tab_assets = board_image_asset_ids(
            &board,
            None,
            None,
            &HashMap::new(),
        )?;
        assert!(default_tab_assets.contains(&"asset-4".to_string()));
        assert!(!default_tab_assets.contains(&"asset-5".to_string()));

        let second_tab_assets = board_image_asset_ids(
            &board,
            None,
            None,
            &HashMap::from([(
                "ptv1".to_string(),
                "t2".to_string(),
            )]),
        )?;
        assert!(!second_tab_assets.contains(&"asset-4".to_string()));
        assert!(second_tab_assets.contains(&"asset-5".to_string()));

        Ok(())
    }

    #[test]
    fn embedded_raster_image_renders_actual_pixels_in_board_and_item() -> Result<()> {
        let mut solid = Pixmap::new(16, 16).unwrap();
        solid.fill(resvg::tiny_skia::Color::from_rgba8(230, 20, 20, 255));
        let red_png = solid.encode_png().unwrap();

        let mut props = HashMap::new();
        props.insert(
            "display".into(),
            "cover".into(),
        );
        let mut cover = sample_item(
            "img-cover",
            "image",
            Content {
                title: "Phone".into(),
                properties: props,
                ..Default::default()
            },
        );
        cover.asset_id = "asset-red".into();

        let mut layout = Layout::default();
        layout.placements.insert(
            "p1".into(),
            Placement {
                id: "p1".into(),
                item_id: "img-cover".into(),
                x: 0.0,
                y: 0.0,
                width: 240.0,
                height: 420.0,
                auto_height: false,
                group_id: String::new(),
                tabs: Vec::new(),
                collection_layout: String::new(),
                collection_view: None,
                tab_id: String::new(),
                layer: 0,
            },
        );

        let board = Board {
            board: sample_item(
                "b1",
                "board",
                Content::default(),
            ),
            items: vec![cover.clone()],
            ancestors: Vec::new(),
            layout,
            can_edit: true,
        };

        let mut images = HashMap::new();
        images.insert(
            "asset-red".to_string(),
            EmbeddedImage::new(
                "IMAGE/PNG; charset=binary",
                red_png.clone(),
            ),
        );

        let board_out = render_board(BoardRenderInput {
            board,
            previews: BTreeMap::new(),
            images,
            frame_id: None,
            selection: None,
            tab_selections: HashMap::new(),
            width: Some(480),
            theme: Theme::Dark,
            show_diagnostics: false,
            include_warnings: false,
        })?;
        let board_px = Pixmap::decode_png(&board_out.png).unwrap();
        let has_red_board = board_px
            .pixels()
            .iter()
            .any(|p| p.red() > 200 && p.green() < 40 && p.blue() < 40);
        assert!(
            has_red_board,
            "Expected embedded red image pixels in board PNG"
        );

        let item_out = render_item(ItemRenderInput {
            item: cover,
            preview: None,
            image: Some(EmbeddedImage::new(
                "image/png",
                red_png,
            )),
            width: Some(240.0),
            height: Some(420.0),
            auto_height: false,
            output_width: Some(480),
            theme: Theme::Dark,
        })?;
        let item_px = Pixmap::decode_png(&item_out.png).unwrap();
        let has_red_item = item_px
            .pixels()
            .iter()
            .any(|p| p.red() > 200 && p.green() < 40 && p.blue() < 40);
        assert!(
            has_red_item,
            "Expected embedded red image pixels in item PNG"
        );

        Ok(())
    }
}
