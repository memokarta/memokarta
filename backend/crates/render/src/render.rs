use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fmt::Write as _,
    sync::LazyLock,
};

use mind_domain::{
    Board, CardField, CollectionPreview, Connection, Content, Error, Item, Placement,
    Result,
};
use resvg::{
    tiny_skia::{Pixmap, Transform},
    usvg::{
        FontdbResolver, ImageHrefResolver, ImageKind, Options, Resolvers, Tree,
        fontdb::Database,
    },
};
use serde_json::{Value, json};

use crate::layout::{
    BoardDiagnostics, Rect, Side, analyze_board, bezier_controls, cover_port_offsets,
    default_layer, default_width, display_of, effective_rect, estimate_height, eval_bezier,
    has_primary_source, is_auto_height_active, is_container, measure_text_px, route_edge,
    tab_view_header_height, truncate_line, visible_fields, wrap_text,
};

pub const DEFAULT_BOARD_WIDTH: u32 = 1280;
pub const MIN_RENDER_DIM: u32 = 240;
pub const MAX_RENDER_DIM: u32 = 2400;
pub const MAX_RENDER_PIXELS: u64 = 4_000_000;
pub const MAX_RENDER_PLACEMENTS: usize = 500;
pub const MAX_RENDER_CONNECTIONS: usize = 1000;
pub const MAX_EMBEDDED_IMAGES: usize = 24;
pub const MAX_EMBEDDED_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_LINES_PER_CARD: usize = 40;
const VIEWPORT_PADDING: f64 = 48.0;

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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Theme {
    #[default]
    Light,
    Dark,
}

impl Theme {
    pub fn parse(value: Option<&str>) -> Result<Self> {
        match value {
            None | Some("") | Some("light") => Ok(Self::Light),
            Some("dark") => Ok(Self::Dark),
            Some(_) => Err(Error::Invalid(
                "Theme must be 'light' or 'dark'",
            )),
        }
    }

    fn palette(self) -> Palette {
        match self {
            Self::Light => Palette {
                canvas: "#f7f7f5",
                dots: "#d7d7d3",
                surface: "#ffffff",
                ink: "#1d1e20",
                subtle: "#68696e",
                line: "#e6e6e4",
                line_strong: "#d6d7da",
                soft: "#f2f2f1",
                blue: "#2953f4",
                wash: "#eef2ff",
                danger: "#ca3646",
                semantic_edge: "#5387ff",
                muted_edge: "#8999af",
                tone_green: "#187640",
                tone_blue: "#315cd5",
                tone_red: "#bc3445",
                card_border: "#282821",
                card_border_opacity: 0.12,
                frame_fill_opacity: 0.48,
                tab_view_fill_opacity: 0.62,
                shadow_opacity: 0.08,
            },
            Self::Dark => Palette {
                canvas: "#19191b",
                dots: "#363639",
                surface: "#262628",
                ink: "#f5f5f3",
                subtle: "#b1b1b5",
                line: "#39393b",
                line_strong: "#48484c",
                soft: "#343436",
                blue: "#86a7ff",
                wash: "#343952",
                danger: "#ff8b95",
                semantic_edge: "#5387ff",
                muted_edge: "#8999af",
                tone_green: "#8edcac",
                tone_blue: "#86a7ff",
                tone_red: "#ff9a9f",
                card_border: "#ffffff",
                card_border_opacity: 0.10,
                frame_fill_opacity: 0.42,
                tab_view_fill_opacity: 0.58,
                shadow_opacity: 0.24,
            },
        }
    }
}

#[derive(Clone, Copy)]
struct Palette {
    canvas: &'static str,
    dots: &'static str,
    surface: &'static str,
    ink: &'static str,
    subtle: &'static str,
    line: &'static str,
    line_strong: &'static str,
    soft: &'static str,
    blue: &'static str,
    wash: &'static str,
    danger: &'static str,
    semantic_edge: &'static str,
    muted_edge: &'static str,
    tone_green: &'static str,
    tone_blue: &'static str,
    tone_red: &'static str,
    card_border: &'static str,
    card_border_opacity: f64,
    frame_fill_opacity: f64,
    tab_view_fill_opacity: f64,
    shadow_opacity: f64,
}

#[derive(Clone)]
pub struct EmbeddedImage {
    pub media_type: String,
    pub base64: String,
}

pub struct BoardRenderInput {
    pub board: Board,
    pub previews: BTreeMap<String, CollectionPreview>,
    pub images: HashMap<String, EmbeddedImage>,
    pub frame_id: Option<String>,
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

pub fn is_supported_raster_mime(mime: &str) -> bool {
    matches!(
        mime,
        "image/png" | "image/jpeg" | "image/jpg" | "image/webp" | "image/gif"
    )
}

fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c if (c as u32) < 0x20 && !matches!(c, '\t' | '\n' | '\r') => {}
            c => out.push(c),
        }
    }
    out
}

fn default_color_name(kind: &str, display: Option<&str>) -> &'static str {
    if display.is_some() {
        return "paper";
    }
    match kind {
        "note" => "lemon",
        "board" | "shape" => "sky",
        "record" => "coral",
        "collection" => "lime",
        "drawing" => "ink",
        _ => "paper",
    }
}

fn card_colors(
    item: &Item,
    display: Option<&str>,
    palette: Palette,
) -> (
    &'static str,
    &'static str,
    &'static str,
) {
    let color = if item.content.color.is_empty() {
        default_color_name(&item.kind, display)
    } else {
        item.content.color.as_str()
    };

    match color {
        "lemon" => ("#fff294", "#332e18", "lemon"),
        "sky" => ("#c9dcff", "#22304c", "sky"),
        "lime" => ("#d9ee9a", "#29320e", "lime"),
        "coral" => ("#ffb29f", "#472821", "coral"),
        "rose" => ("#ffd3e0", "#49212d", "rose"),
        "ink" => ("#292a2c", "#fcfcfc", "ink"),
        _ => (
            palette.surface,
            palette.ink,
            "paper",
        ),
    }
}

fn field_tone_color(
    tone: &str,
    fallback: &'static str,
    colored_card: bool,
    palette: Palette,
) -> &'static str {
    if colored_card {
        return fallback;
    }
    match tone {
        "green" => palette.tone_green,
        "blue" => palette.tone_blue,
        "red" => palette.tone_red,
        _ => fallback,
    }
}

fn item_title(item: &Item) -> String {
    if !item.content.title.is_empty() {
        return item.content.title.clone();
    }
    match item.kind.as_str() {
        "note" => "Note",
        "document" => "Document",
        "board" => "Board",
        "bookmark" => "Link",
        "image" => "Image",
        "file" => "File",
        "checklist" => "Checklist",
        "text" => "Text",
        "record" => "Card",
        "derivative" => "Snapshot",
        "collection" => "Collection",
        "drawing" => "Drawing",
        "frame" => "Frame",
        "tab_view" => "Tabbed frame",
        "tabs" => "Navigation",
        "list" => "List",
        "columns" => "Columns",
        "column" => "Column",
        "shape" => "Shape",
        other => other,
    }
    .to_owned()
}

fn primary_source_label(content: &Content) -> Option<String> {
    if !has_primary_source(content) {
        return None;
    }
    if let Some(label) = content
        .properties
        .get("source_label")
        .filter(|s| !s.is_empty())
    {
        return Some(label.clone());
    }
    url::Url::parse(content.url.trim())
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .or_else(|| Some(content.url.clone()))
}

fn valid_svg_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 64_000
        && path.chars().all(|c| {
            c.is_ascii_digit()
                || matches!(
                    c,
                    'M' | 'm'
                        | 'L'
                        | 'l'
                        | 'H'
                        | 'h'
                        | 'V'
                        | 'v'
                        | 'C'
                        | 'c'
                        | 'S'
                        | 's'
                        | 'Q'
                        | 'q'
                        | 'T'
                        | 't'
                        | 'A'
                        | 'a'
                        | 'Z'
                        | 'z'
                        | '.'
                        | ','
                        | '-'
                        | '+'
                        | 'e'
                        | 'E'
                        | ' '
                        | '\t'
                        | '\n'
                        | '\r'
                )
        })
}

fn parse_view_box(box_str: &str) -> Option<(f64, f64, f64, f64)> {
    let nums: Vec<f64> = box_str
        .split(|c: char| c.is_ascii_whitespace() || c == ',')
        .filter(|part| !part.is_empty())
        .map(|part| part.parse::<f64>().ok())
        .collect::<Option<Vec<_>>>()?;
    if nums.len() != 4
        || nums.iter().any(|v| !v.is_finite())
        || nums[2] <= 0.0
        || nums[3] <= 0.0
    {
        return None;
    }
    Some((
        nums[0], nums[1], nums[2], nums[3],
    ))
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

fn rasterize_svg(svg: &str, width: u32, height: u32) -> Result<Vec<u8>> {
    let options = Options {
        font_family: "Noto Sans".into(),
        font_size: 14.0,
        ..Options::default()
    };

    // Security: strictly forbid filesystem image reads and nested SVG decoding.
    let image_href = ImageHrefResolver {
        resolve_data: Box::new(
            |mime, data, _, _| match mime {
                "image/png" => Some(ImageKind::PNG(data)),
                "image/jpeg" | "image/jpg" => Some(ImageKind::JPEG(data)),
                "image/webp" => Some(ImageKind::WEBP(data)),
                "image/gif" => Some(ImageKind::GIF(data)),
                _ => None,
            },
        ),
        resolve_string: Box::new(|_, _, _| None),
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

struct SvgWriter {
    buf: String,
    defs: String,
    clip_seq: usize,
    palette: Palette,
}

impl SvgWriter {
    fn new(palette: Palette) -> Self {
        Self {
            buf: String::with_capacity(16 * 1024),
            defs: String::with_capacity(2048),
            clip_seq: 0,
            palette,
        }
    }

    fn next_clip(&mut self, x: f64, y: f64, w: f64, h: f64, r: f64) -> String {
        self.clip_seq += 1;
        let id = format!("c{}", self.clip_seq);
        let _ = writeln!(
            self.defs,
            r#"<clipPath id="{id}"><rect x="{x:.1}" y="{y:.1}" width="{w:.1}" height="{h:.1}" rx="{r:.1}" ry="{r:.1}"/></clipPath>"#
        );
        id
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_text(
        &mut self,
        x: f64,
        y: f64,
        text: &str,
        size: f64,
        fill: &str,
        weight: &str,
        opacity: f64,
        mono: bool,
        anchor: &str,
    ) {
        if text.is_empty() {
            return;
        }
        let family = if mono { "Noto Sans Mono" } else { "Noto Sans" };
        let op = if (opacity - 1.0).abs() > 0.01 {
            format!(r#" opacity="{opacity:.2}""#)
        } else {
            String::new()
        };
        let ta = if anchor == "start" {
            String::new()
        } else {
            format!(r#" text-anchor="{anchor}""#)
        };
        let _ = writeln!(
            self.buf,
            r#"<text x="{x:.1}" y="{y:.1}" font-family="{family}" font-size="{size:.1}" font-weight="{weight}" fill="{fill}"{op}{ta}>{}</text>"#,
            escape_xml(text),
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_card_shell(
        &mut self,
        rect: Rect,
        fill: &str,
        fill_opacity: f64,
        stroke: &str,
        stroke_opacity: f64,
        stroke_width: f64,
        dashed: bool,
        radius: f64,
        shadow: bool,
    ) {
        if shadow {
            let _ = writeln!(
                self.buf,
                r##"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" rx="{radius:.1}" ry="{radius:.1}" fill="#000000" opacity="{:.2}"/>"##,
                rect.x,
                rect.y + 3.0,
                rect.width,
                rect.height,
                self.palette.shadow_opacity,
            );
        }
        let dash = if dashed {
            r#" stroke-dasharray="6 4""#
        } else {
            ""
        };
        let _ = writeln!(
            self.buf,
            r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" rx="{radius:.1}" ry="{radius:.1}" fill="{fill}" fill-opacity="{fill_opacity:.2}" stroke="{stroke}" stroke-opacity="{stroke_opacity:.2}" stroke-width="{stroke_width:.1}"{dash}/>"#,
            rect.x, rect.y, rect.width, rect.height,
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_card(
        &mut self,
        rect: Rect,
        place: &Placement,
        item: &Item,
        preview: Option<&CollectionPreview>,
        image: Option<&EmbeddedImage>,
        active_tab: Option<&str>,
    ) {
        let p = self.palette;
        let display = display_of(item);
        let (bg, fg, color_name) = card_colors(item, display, p);
        let colored_card = !matches!(color_name, "paper" | "ink");
        let subtle = if colored_card { fg } else { p.subtle };
        let subtle_op = if colored_card { 0.78 } else { 1.0 };
        let auto_h = is_auto_height_active(place, item);
        let heading = item_title(item);

        // Frameless / special container shells
        match (item.kind.as_str(), display) {
            ("frame" | "column", _) => {
                let dashed = item.kind == "frame";
                self.draw_card_shell(
                    rect,
                    bg,
                    p.frame_fill_opacity,
                    p.line_strong,
                    1.0,
                    1.5,
                    dashed,
                    15.0,
                    false,
                );
                let title_str = truncate_line(
                    &heading,
                    (rect.width - 42.0).max(40.0),
                    14.0,
                );
                self.draw_text(
                    rect.x + 18.0,
                    rect.y + 28.0,
                    &title_str,
                    14.0,
                    fg,
                    "600",
                    0.75,
                    false,
                    "start",
                );
                return;
            }
            ("tab_view", _) => {
                self.draw_card_shell(
                    rect,
                    p.surface,
                    p.tab_view_fill_opacity,
                    p.line_strong,
                    1.0,
                    1.2,
                    false,
                    16.0,
                    false,
                );
                let clip = self.next_clip(
                    rect.x,
                    rect.y,
                    rect.width,
                    rect.height,
                    16.0,
                );
                let _ = writeln!(
                    self.buf,
                    r#"<g clip-path="url(#{clip})">"#
                );
                // 48px header bar
                let hdr_h = tab_view_header_height();
                let _ = writeln!(
                    self.buf,
                    r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{hdr_h:.1}" fill="{}"/>"#,
                    rect.x, rect.y, rect.width, p.surface,
                );
                let _ = writeln!(
                    self.buf,
                    r#"<line x1="{:.1}" y1="{:.1}" x2="{:.1}" y2="{:.1}" stroke="{}" stroke-width="1"/>"#,
                    rect.x,
                    rect.y + hdr_h,
                    rect.right(),
                    rect.y + hdr_h,
                    p.line,
                );
                let mut tx = rect.x + 10.0;
                for tab in &place.tabs {
                    let is_active = active_tab == Some(tab.id.as_str());
                    let label = truncate_line(&tab.label, 180.0, 13.0);
                    let pill_w = (measure_text_px(&label, 13.0) + 26.0).clamp(48.0, 210.0);
                    if tx + pill_w > rect.right() - 8.0 {
                        break;
                    }
                    if is_active {
                        let _ = writeln!(
                            self.buf,
                            r#"<rect x="{tx:.1}" y="{:.1}" width="{pill_w:.1}" height="32" rx="9" fill="{}"/>"#,
                            rect.y + 8.0,
                            p.wash,
                        );
                    }
                    self.draw_text(
                        tx + 13.0,
                        rect.y + 28.5,
                        &label,
                        13.0,
                        if is_active { p.blue } else { p.subtle },
                        if is_active { "600" } else { "500" },
                        1.0,
                        false,
                        "start",
                    );
                    tx += pill_w + 4.0;
                }
                let _ = writeln!(self.buf, "</g>");
                return;
            }
            ("text", _) => {
                let source = if item.content.text.is_empty() {
                    heading.as_str()
                } else {
                    item.content.text.as_str()
                };
                let clip = self.next_clip(
                    rect.x,
                    rect.y,
                    rect.width,
                    rect.height,
                    0.0,
                );
                let _ = writeln!(
                    self.buf,
                    r#"<g clip-path="url(#{clip})">"#
                );
                let lines = wrap_text(
                    source,
                    rect.width,
                    26.0,
                    Some(MAX_LINES_PER_CARD),
                );
                for (idx, line) in lines.iter().enumerate() {
                    self.draw_text(
                        rect.x,
                        rect.y + 26.0 + idx as f64 * 33.0,
                        line,
                        26.0,
                        p.ink,
                        "600",
                        1.0,
                        false,
                        "start",
                    );
                }
                let _ = writeln!(self.buf, "</g>");
                return;
            }
            ("shape", _) => {
                let shape = item
                    .content
                    .properties
                    .get("shape")
                    .map(String::as_str)
                    .unwrap_or("ellipse");
                match shape {
                    "rectangle" => {
                        let _ = writeln!(
                            self.buf,
                            r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" rx="12" fill="{bg}"/>"#,
                            rect.x, rect.y, rect.width, rect.height,
                        );
                    }
                    "diamond" => {
                        let _ = writeln!(
                            self.buf,
                            r#"<polygon points="{:.1},{:.1} {:.1},{:.1} {:.1},{:.1} {:.1},{:.1}" fill="{bg}"/>"#,
                            rect.center_x(),
                            rect.y,
                            rect.right(),
                            rect.center_y(),
                            rect.center_x(),
                            rect.bottom(),
                            rect.x,
                            rect.center_y(),
                        );
                    }
                    _ => {
                        let _ = writeln!(
                            self.buf,
                            r#"<ellipse cx="{:.1}" cy="{:.1}" rx="{:.1}" ry="{:.1}" fill="{bg}"/>"#,
                            rect.center_x(),
                            rect.center_y(),
                            rect.width / 2.0,
                            rect.height / 2.0,
                        );
                    }
                }
                if !item.content.title.is_empty() {
                    let label = truncate_line(
                        &item.content.title,
                        rect.width * 0.72,
                        15.0,
                    );
                    self.draw_text(
                        rect.center_x(),
                        rect.center_y() + 5.0,
                        &label,
                        15.0,
                        fg,
                        "600",
                        1.0,
                        false,
                        "middle",
                    );
                }
                return;
            }
            ("drawing", _) => {
                if let (Some(path), Some(box_str)) = (
                    item.content.properties.get("path"),
                    item.content.properties.get("box"),
                ) && valid_svg_path(path)
                    && let Some((vx, vy, vw, vh)) = parse_view_box(box_str)
                {
                    let stroke = if color_name == "ink" { p.ink } else { bg };
                    let sx = rect.width / vw;
                    let sy = rect.height / vh;
                    let _ = writeln!(
                        self.buf,
                        r#"<g transform="translate({:.2},{:.2}) scale({sx:.4},{sy:.4}) translate({:.2},{:.2})"><path d="{path}" fill="none" stroke="{stroke}" stroke-width="{:.2}" stroke-linecap="round" stroke-linejoin="round"/></g>"#,
                        rect.x,
                        rect.y,
                        -vx,
                        -vy,
                        (3.0 / sx.min(sy).max(0.1)).clamp(1.0, 20.0),
                    );
                }
                return;
            }
            ("image", Some("cover")) => {
                let header = 32.0_f64.min(rect.height * 0.4);
                let radius = 28.0_f64
                    .min(rect.width / 2.0)
                    .min((rect.height - header) / 2.0)
                    .max(6.0);
                let label = truncate_line(
                    &heading,
                    rect.width - 8.0,
                    14.0,
                );
                self.draw_text(
                    rect.center_x(),
                    rect.y + 18.0,
                    &label,
                    14.0,
                    p.ink,
                    "600",
                    1.0,
                    false,
                    "middle",
                );
                let img_rect = Rect {
                    x: rect.x,
                    y: rect.y + header,
                    width: rect.width,
                    height: (rect.height - header).max(12.0),
                };
                self.draw_card_shell(
                    img_rect, "#080808", 1.0, p.line, 0.5, 1.0, false, radius, true,
                );
                let clip = self.next_clip(
                    img_rect.x,
                    img_rect.y,
                    img_rect.width,
                    img_rect.height,
                    radius,
                );
                let _ = writeln!(
                    self.buf,
                    r#"<g clip-path="url(#{clip})">"#
                );
                self.draw_embedded_image(
                    img_rect,
                    image,
                    "xMidYMin slice",
                );
                let _ = writeln!(self.buf, "</g>");
                self.draw_card_badges(rect, item);
                return;
            }
            _ => {}
        }

        // Standard card shell
        let radius = if display == Some("destination") {
            11.0
        } else {
            15.0
        };
        let (stroke_color, stroke_op) = if display.is_some()
            || matches!(
                item.kind.as_str(),
                "list" | "columns" | "tabs"
            ) {
            (p.line, 1.0)
        } else {
            (
                p.card_border,
                p.card_border_opacity,
            )
        };
        let shell_bg = match item.kind.as_str() {
            "list" | "columns" | "tabs" => p.surface,
            "image" if display.is_none() => p.soft,
            "image" if display == Some("preview") => p.surface,
            _ => bg,
        };
        self.draw_card_shell(
            rect,
            shell_bg,
            1.0,
            stroke_color,
            stroke_op,
            1.0,
            false,
            radius,
            true,
        );

        let clip = self.next_clip(
            rect.x,
            rect.y,
            rect.width,
            rect.height,
            radius,
        );
        let _ = writeln!(
            self.buf,
            r#"<g clip-path="url(#{clip})">"#
        );

        match (item.kind.as_str(), display) {
            (_, Some("composed")) => {
                self.draw_composed_body(
                    rect,
                    item,
                    fg,
                    subtle,
                    subtle_op,
                    colored_card,
                    auto_h,
                );
            }
            (_, Some("compact" | "summary")) => {
                self.draw_compact_or_summary_body(
                    rect,
                    item,
                    display == Some("summary"),
                    fg,
                    subtle,
                    subtle_op,
                    colored_card,
                    auto_h,
                );
            }
            ("bookmark", Some("destination")) => {
                let active = item
                    .content
                    .properties
                    .get("active")
                    .map(String::as_str)
                    == Some("true");
                if active {
                    let _ = writeln!(
                        self.buf,
                        r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" fill="{}"/>"#,
                        rect.x, rect.y, rect.width, rect.height, p.wash,
                    );
                }
                let label = truncate_line(
                    &heading,
                    (rect.width - 20.0).max(20.0),
                    13.0,
                );
                self.draw_text(
                    rect.center_x(),
                    rect.center_y() + 4.5,
                    &label,
                    13.0,
                    if active { p.blue } else { fg },
                    "600",
                    1.0,
                    false,
                    "middle",
                );
            }
            ("image", Some("preview")) => {
                let action_h = 42.0;
                let top_h = (rect.height - action_h).max(40.0);
                let thumb_w = (rect.width * 0.32).clamp(36.0, 90.0);
                let thumb = Rect {
                    x: rect.x + 13.0,
                    y: rect.y + 13.0,
                    width: thumb_w,
                    height: (top_h - 26.0).max(24.0),
                };
                let tclip = self.next_clip(
                    thumb.x,
                    thumb.y,
                    thumb.width,
                    thumb.height,
                    10.0,
                );
                let _ = writeln!(
                    self.buf,
                    r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" rx="10" fill="{}"/>"#,
                    thumb.x, thumb.y, thumb.width, thumb.height, p.soft,
                );
                let _ = writeln!(
                    self.buf,
                    r#"<g clip-path="url(#{tclip})">"#
                );
                self.draw_embedded_image(thumb, image, "xMidYMid slice");
                let _ = writeln!(self.buf, "</g>");

                let text_x = thumb.right() + 14.0;
                let text_w = (rect.right() - 13.0 - text_x).max(40.0);
                let mut cy = rect.y + 24.0;
                if let Some(src) = primary_source_label(&item.content) {
                    let s = truncate_line(&src, text_w, 12.0);
                    self.draw_text(
                        text_x, cy, &s, 12.0, p.subtle, "500", 1.0, false, "start",
                    );
                    cy += 20.0;
                }
                for line in wrap_text(
                    &heading,
                    text_w,
                    16.0,
                    Some(2),
                ) {
                    self.draw_text(
                        text_x, cy, &line, 16.0, p.ink, "600", 1.0, false, "start",
                    );
                    cy += 21.0;
                }
                let _ = writeln!(
                    self.buf,
                    r#"<line x1="{:.1}" y1="{:.1}" x2="{:.1}" y2="{:.1}" stroke="{}" stroke-width="1"/>"#,
                    rect.x,
                    rect.y + top_h,
                    rect.right(),
                    rect.y + top_h,
                    p.line,
                );
                let link_label = item
                    .content
                    .properties
                    .get("link_label")
                    .filter(|s| !s.is_empty())
                    .cloned()
                    .unwrap_or_else(|| "Open link".into());
                let lbl = truncate_line(
                    &link_label,
                    (rect.width - 42.0).max(40.0),
                    13.0,
                );
                self.draw_text(
                    rect.x + 15.0,
                    rect.y + top_h + 25.0,
                    &lbl,
                    13.0,
                    p.ink,
                    "500",
                    1.0,
                    false,
                    "start",
                );
            }
            ("image", _) => {
                self.draw_embedded_image(rect, image, "xMidYMid meet");
                if !item.content.title.is_empty() {
                    let lbl = truncate_line(
                        &item.content.title,
                        (rect.width - 28.0).max(32.0),
                        12.0,
                    );
                    let pill_w =
                        (measure_text_px(&lbl, 12.0) + 16.0).min(rect.width - 16.0);
                    let _ = writeln!(
                        self.buf,
                        r#"<rect x="{:.1}" y="{:.1}" width="{pill_w:.1}" height="24" rx="7" fill="{}" fill-opacity="0.9"/>"#,
                        rect.x + 8.0,
                        rect.bottom() - 32.0,
                        p.surface,
                    );
                    self.draw_text(
                        rect.x + 16.0,
                        rect.bottom() - 16.0,
                        &lbl,
                        12.0,
                        p.ink,
                        "500",
                        1.0,
                        false,
                        "start",
                    );
                }
            }
            ("tabs", _) => {
                let mut tx = rect.x + 6.0;
                let count = item.content.rows.len().max(1);
                let slot_w = ((rect.width - 12.0) / count as f64).max(48.0);
                for (idx, row) in item.content.rows.iter().enumerate() {
                    let is_first = idx == 0;
                    if is_first {
                        let _ = writeln!(
                            self.buf,
                            r#"<rect x="{tx:.1}" y="{:.1}" width="{:.1}" height="{:.1}" rx="10" fill="{}"/>"#,
                            rect.y + 5.0,
                            (slot_w - 3.0).max(20.0),
                            (rect.height - 10.0).max(16.0),
                            p.wash,
                        );
                    }
                    let lbl = truncate_line(
                        &row.label,
                        (slot_w - 16.0).max(24.0),
                        13.0,
                    );
                    self.draw_text(
                        tx + slot_w / 2.0,
                        rect.center_y() + 4.5,
                        &lbl,
                        13.0,
                        if is_first { p.blue } else { p.subtle },
                        if is_first { "600" } else { "500" },
                        1.0,
                        false,
                        "middle",
                    );
                    tx += slot_w;
                }
            }
            ("list" | "columns", _) => {
                self.draw_list_or_columns(rect, item);
            }
            ("board", _) => {
                // Stylized blue folder icon matching cards.css
                let fx = rect.x + 18.0;
                let fy = rect.y + 22.0;
                let _ = writeln!(
                    self.buf,
                    r##"<rect x="{fx:.1}" y="{fy:.1}" width="29" height="12" rx="5" fill="#2447c9"/>"##
                );
                let _ = writeln!(
                    self.buf,
                    r##"<rect x="{fx:.1}" y="{:.1}" width="73" height="49" rx="6" fill="#2447c9"/>"##,
                    fy + 6.0
                );
                let _ = writeln!(
                    self.buf,
                    r##"<rect x="{:.1}" y="{:.1}" width="59" height="39" rx="4" fill="#ffffff"/>"##,
                    fx + 7.0,
                    fy + 10.0
                );
                let _ = writeln!(
                    self.buf,
                    r##"<rect x="{:.1}" y="{:.1}" width="72" height="38" rx="6" fill="#4976ff"/>"##,
                    fx + 3.0,
                    fy + 18.0
                );
                let lbl = truncate_line(
                    &heading,
                    (rect.width - 52.0).max(40.0),
                    17.0,
                );
                self.draw_text(
                    rect.x + 18.0,
                    rect.bottom() - 20.0,
                    &lbl,
                    17.0,
                    fg,
                    "600",
                    1.0,
                    false,
                    "start",
                );
            }
            ("bookmark", _) => {
                let ix = rect.x + 16.0;
                let iy = rect.center_y() - 18.0;
                let _ = writeln!(
                    self.buf,
                    r#"<rect x="{ix:.1}" y="{iy:.1}" width="36" height="36" rx="11" fill="{fg}" fill-opacity="0.07"/>"#
                );
                self.draw_text(
                    ix + 18.0,
                    iy + 23.0,
                    "↗",
                    16.0,
                    fg,
                    "600",
                    0.72,
                    false,
                    "middle",
                );
                let tx = ix + 48.0;
                let tw = (rect.right() - 16.0 - tx).max(40.0);
                let lbl = truncate_line(&heading, tw, 15.0);
                let sub = if !item.content.text.is_empty() {
                    item.content.text.clone()
                } else {
                    primary_source_label(&item.content).unwrap_or_default()
                };
                if sub.is_empty() {
                    self.draw_text(
                        tx,
                        rect.center_y() + 5.0,
                        &lbl,
                        15.0,
                        fg,
                        "600",
                        1.0,
                        false,
                        "start",
                    );
                } else {
                    self.draw_text(
                        tx,
                        rect.center_y() - 2.0,
                        &lbl,
                        15.0,
                        fg,
                        "600",
                        1.0,
                        false,
                        "start",
                    );
                    let sub_t = truncate_line(&sub, tw, 12.0);
                    self.draw_text(
                        tx,
                        rect.center_y() + 16.0,
                        &sub_t,
                        12.0,
                        fg,
                        "400",
                        0.72,
                        false,
                        "start",
                    );
                }
            }
            ("collection", _) => {
                let count = preview.map(|pr| pr.count).unwrap_or(0);
                let title_w = (rect.width - 70.0).max(40.0);
                let lbl = truncate_line(&heading, title_w, 16.0);
                self.draw_text(
                    rect.x + 14.0,
                    rect.y + 30.0,
                    &lbl,
                    16.0,
                    fg,
                    "600",
                    1.0,
                    false,
                    "start",
                );
                let count_s = count.to_string();
                let cw = (measure_text_px(&count_s, 12.0) + 12.0).max(23.0);
                let _ = writeln!(
                    self.buf,
                    r#"<rect x="{:.1}" y="{:.1}" width="{cw:.1}" height="21" rx="7" fill="{fg}" fill-opacity="0.1"/>"#,
                    rect.right() - 14.0 - cw,
                    rect.y + 13.0,
                );
                self.draw_text(
                    rect.right() - 14.0 - cw / 2.0,
                    rect.y + 27.5,
                    &count_s,
                    12.0,
                    fg,
                    "600",
                    1.0,
                    false,
                    "middle",
                );
                let mut cy = rect.y + 56.0;
                if let Some(pr) = preview {
                    if pr.entries.is_empty() {
                        self.draw_text(
                            rect.x + 14.0,
                            cy,
                            "No cards yet",
                            13.0,
                            fg,
                            "400",
                            0.7,
                            false,
                            "start",
                        );
                    } else {
                        for entry in pr.entries.iter().take(5) {
                            if cy > rect.bottom() - 10.0 {
                                break;
                            }
                            let el = truncate_line(
                                if entry.label.is_empty() {
                                    &entry.kind
                                } else {
                                    &entry.label
                                },
                                (rect.width - 54.0).max(40.0),
                                13.0,
                            );
                            let _ = writeln!(
                                self.buf,
                                r#"<rect x="{:.1}" y="{:.1}" width="18" height="18" rx="5" fill="{}" stroke="{fg}" stroke-opacity="0.12"/>"#,
                                rect.x + 14.0,
                                cy - 13.0,
                                p.surface,
                            );
                            self.draw_text(
                                rect.x + 40.0,
                                cy,
                                &el,
                                13.0,
                                fg,
                                "400",
                                1.0,
                                false,
                                "start",
                            );
                            cy += 25.0;
                        }
                    }
                }
            }
            ("checklist", _) => {
                let inner_w = (rect.width - 36.0).max(40.0);
                let lbl = truncate_line(&heading, inner_w, 17.0);
                self.draw_text(
                    rect.x + 18.0,
                    rect.y + 34.0,
                    &lbl,
                    17.0,
                    fg,
                    "600",
                    1.0,
                    false,
                    "start",
                );
                let mut cy = rect.y + 62.0;
                for line in item
                    .content
                    .text
                    .lines()
                    .filter(|l| !l.is_empty())
                    .take(MAX_LINES_PER_CARD)
                {
                    if cy > rect.bottom() - 8.0 {
                        break;
                    }
                    let done = line.starts_with("[x] ");
                    let body = line.strip_prefix("[x] ").unwrap_or(line);
                    let box_op = if done { 0.55 } else { 0.85 };
                    let _ = writeln!(
                        self.buf,
                        r#"<rect x="{:.1}" y="{:.1}" width="14" height="14" rx="3" fill="none" stroke="{fg}" stroke-opacity="{box_op:.2}" stroke-width="1.5"/>"#,
                        rect.x + 18.0,
                        cy - 11.0,
                    );
                    if done {
                        let _ = writeln!(
                            self.buf,
                            r#"<path d="M{:.1},{:.1} L{:.1},{:.1} L{:.1},{:.1}" fill="none" stroke="{fg}" stroke-width="1.8" stroke-linecap="round"/>"#,
                            rect.x + 21.0,
                            cy - 4.0,
                            rect.x + 24.0,
                            cy - 1.0,
                            rect.x + 29.0,
                            cy - 8.0,
                        );
                    }
                    let txt = truncate_line(
                        body,
                        (inner_w - 24.0).max(32.0),
                        14.0,
                    );
                    self.draw_text(
                        rect.x + 40.0,
                        cy,
                        &txt,
                        14.0,
                        fg,
                        "400",
                        if done { 0.58 } else { 1.0 },
                        false,
                        "start",
                    );
                    cy += 30.0;
                }
            }
            ("document", _) => {
                let inner_w = (rect.width - 36.0).max(40.0);
                // Doc icon stamp
                let _ = writeln!(
                    self.buf,
                    r#"<rect x="{:.1}" y="{:.1}" width="40" height="40" rx="12" fill="{}" stroke="{}" stroke-width="1"/>"#,
                    rect.x + 18.0,
                    rect.y + 18.0,
                    p.surface,
                    p.line,
                );
                self.draw_text(
                    rect.x + 38.0,
                    rect.y + 43.0,
                    "DOC",
                    10.0,
                    p.blue,
                    "700",
                    1.0,
                    false,
                    "middle",
                );
                let lbl = truncate_line(&heading, inner_w, 17.0);
                self.draw_text(
                    rect.x + 18.0,
                    rect.y + 84.0,
                    &lbl,
                    17.0,
                    fg,
                    "600",
                    1.0,
                    false,
                    "start",
                );
                if item.content.text.is_empty() {
                    for (idx, w_frac) in [1.0, 0.85, 0.92, 0.65].iter().enumerate() {
                        let _ = writeln!(
                            self.buf,
                            r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="6" rx="3" fill="{fg}" opacity="0.1"/>"#,
                            rect.x + 18.0,
                            rect.y + 104.0 + idx as f64 * 15.0,
                            inner_w * w_frac,
                        );
                    }
                } else {
                    let mut cy = rect.y + 112.0;
                    for line in wrap_text(
                        &item.content.text,
                        inner_w,
                        14.5,
                        Some(MAX_LINES_PER_CARD),
                    ) {
                        if cy > rect.bottom() - 12.0 {
                            break;
                        }
                        self.draw_text(
                            rect.x + 18.0,
                            cy,
                            &line,
                            14.5,
                            fg,
                            "400",
                            0.88,
                            false,
                            "start",
                        );
                        cy += 22.0;
                    }
                }
            }
            _ => {
                // Plain note, record, file, etc.
                let inner_w = (rect.width - 36.0).max(40.0);
                let is_note = item.kind == "note";
                let title_size = if is_note { 19.0 } else { 17.0 };
                let title_lh = if is_note { 24.0 } else { 21.5 };
                let body_size = if is_note { 17.0 } else { 15.0 };
                let body_lh = if is_note { 24.5 } else { 23.0 };
                let mut cy = rect.y + 18.0;

                if !item.content.title.is_empty() || item.content.text.is_empty() {
                    let max_t = if auto_h { Some(6) } else { Some(1) };
                    for line in wrap_text(
                        &heading, inner_w, title_size, max_t,
                    ) {
                        self.draw_text(
                            rect.x + 18.0,
                            cy + title_size * 0.85,
                            &line,
                            title_size,
                            fg,
                            "600",
                            1.0,
                            false,
                            "start",
                        );
                        cy += title_lh;
                    }
                    cy += 10.0;
                }

                if !item.content.text.is_empty() {
                    for line in wrap_text(
                        &item.content.text,
                        inner_w,
                        body_size,
                        Some(MAX_LINES_PER_CARD),
                    ) {
                        if cy + body_size > rect.bottom() - 8.0 && !auto_h {
                            break;
                        }
                        self.draw_text(
                            rect.x + 18.0,
                            cy + body_size * 0.85,
                            &line,
                            body_size,
                            fg,
                            "400",
                            1.0,
                            false,
                            "start",
                        );
                        cy += body_lh;
                    }
                }

                if !item.content.tags.is_empty() {
                    let tag_y = (rect.bottom() - 34.0).max(cy + 8.0);
                    if tag_y < rect.bottom() - 10.0 {
                        let mut tx = rect.x + 18.0;
                        for tag in &item.content.tags {
                            let tw = measure_text_px(tag, 11.0) + 16.0;
                            if tx + tw > rect.right() - 14.0 {
                                break;
                            }
                            let _ = writeln!(
                                self.buf,
                                r#"<rect x="{tx:.1}" y="{tag_y:.1}" width="{tw:.1}" height="20" rx="6" fill="{fg}" fill-opacity="0.09"/>"#
                            );
                            self.draw_text(
                                tx + 8.0,
                                tag_y + 13.5,
                                tag,
                                11.0,
                                fg,
                                "500",
                                0.9,
                                false,
                                "start",
                            );
                            tx += tw + 5.0;
                        }
                    }
                }
            }
        }

        let _ = writeln!(self.buf, "</g>");
        self.draw_card_badges(rect, item);
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_composed_body(
        &mut self,
        rect: Rect,
        item: &Item,
        fg: &'static str,
        subtle: &'static str,
        subtle_op: f64,
        colored_card: bool,
        auto_h: bool,
    ) {
        let p = self.palette;
        let inner_x = rect.x + 16.0;
        let inner_w = (rect.width - 32.0).max(48.0);
        let mut cy = rect.y + 14.0;

        if !item.content.title.is_empty() {
            let max_t = if auto_h { Some(6) } else { Some(1) };
            for line in wrap_text(
                &item.content.title,
                (inner_w - 18.0).max(32.0),
                16.0,
                max_t,
            ) {
                self.draw_text(
                    inner_x,
                    cy + 15.0,
                    &line,
                    16.0,
                    fg,
                    "600",
                    1.0,
                    false,
                    "start",
                );
                cy += 20.5;
            }
            cy += 8.0;
        }

        if !item.content.text.is_empty() {
            let limit = if auto_h {
                Some(MAX_LINES_PER_CARD)
            } else {
                Some(3)
            };
            for line in wrap_text(
                &item.content.text,
                inner_w,
                13.0,
                limit,
            ) {
                if !auto_h && cy + 14.0 > rect.bottom() - 10.0 {
                    break;
                }
                self.draw_text(
                    inner_x,
                    cy + 13.0,
                    &line,
                    13.0,
                    fg,
                    "400",
                    0.84,
                    false,
                    "start",
                );
                cy += 19.0;
            }
            cy += 8.0;
        }

        let fields = visible_fields(&item.content);
        if !fields.is_empty() {
            let label_w = (inner_w * 0.32).max(48.0);
            let val_x = inner_x + label_w + 9.0;
            let val_w = (inner_w - label_w - 9.0).max(48.0);

            for field in fields {
                if !auto_h && cy + 18.0 > rect.bottom() - 8.0 {
                    break;
                }
                let shown = if field.short_value.is_empty() {
                    &field.value
                } else {
                    &field.short_value
                };
                let tone = field_tone_color(
                    &field.tone,
                    fg,
                    colored_card,
                    p,
                );
                if matches!(
                    field.kind.as_str(),
                    "status" | "solid" | "dashed"
                ) {
                    let val_lines_count = self.draw_field_value(
                        inner_x, cy, inner_w, field, shown, tone, auto_h,
                    );
                    let row_h = (val_lines_count as f64 * 19.0).max(23.0);
                    cy += row_h + 6.0;
                    continue;
                }
                let label_lines = if auto_h {
                    wrap_text(
                        &field.name,
                        label_w,
                        12.0,
                        Some(4),
                    )
                } else {
                    vec![truncate_line(&field.name, label_w, 12.0)]
                };
                for (li, l) in label_lines.iter().enumerate() {
                    self.draw_text(
                        inner_x,
                        cy + 14.0 + li as f64 * 17.0,
                        l,
                        12.0,
                        fg,
                        "400",
                        0.74,
                        false,
                        "start",
                    );
                }

                let val_lines_count = self.draw_field_value(
                    val_x, cy, val_w, field, shown, tone, auto_h,
                );
                let row_h =
                    (label_lines.len().max(val_lines_count) as f64 * 19.0).max(23.0);
                cy += row_h + 6.0;
            }
        }

        if let Some(master) = &item.master {
            let my = (rect.bottom() - 14.0).max(cy + 14.0);
            if my <= rect.bottom() - 6.0 {
                let lbl = format!(
                    "Original · v{}",
                    master.version
                );
                self.draw_text(
                    inner_x, my, &lbl, 12.0, fg, "500", 0.76, false, "start",
                );
            }
        }

        if let Some(src) = primary_source_label(&item.content) {
            let sy = if item.master.is_some() {
                (rect.bottom() - 32.0).max(cy + 12.0)
            } else {
                (rect.bottom() - 14.0).max(cy + 12.0)
            };
            if sy <= rect.bottom() - 6.0 {
                let s = truncate_line(&src, inner_w, 12.0);
                self.draw_text(
                    inner_x, sy, &s, 12.0, subtle, "500", subtle_op, false, "start",
                );
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_compact_or_summary_body(
        &mut self,
        rect: Rect,
        item: &Item,
        is_summary: bool,
        fg: &'static str,
        subtle: &'static str,
        subtle_op: f64,
        colored_card: bool,
        auto_h: bool,
    ) {
        let inner_x = rect.x + 17.0;
        let inner_w = (rect.width - 34.0).max(48.0);
        let gap = if auto_h { 12.0 } else { 10.0 };
        let mut cy = rect.y + 15.0;

        let heading = item_title(item);
        let max_t = if auto_h { Some(4) } else { Some(1) };
        for line in wrap_text(
            &heading,
            (inner_w - 18.0).max(32.0),
            16.0,
            max_t,
        ) {
            self.draw_text(
                inner_x,
                cy + 15.0,
                &line,
                16.0,
                fg,
                "600",
                1.0,
                false,
                "start",
            );
            cy += 20.5;
        }
        cy += gap;

        let visible = visible_fields(&item.content);
        let status: Vec<&CardField> = visible
            .iter()
            .copied()
            .filter(|f| f.kind == "status")
            .collect();
        let details: Vec<&CardField> = visible
            .iter()
            .copied()
            .filter(|f| f.kind != "status")
            .collect();

        let summary_text = item
            .content
            .properties
            .get("summary")
            .map(String::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(&item.content.text);

        if (is_summary || details.is_empty()) && !summary_text.is_empty() {
            let max_s = if auto_h {
                Some(MAX_LINES_PER_CARD)
            } else {
                Some(2)
            };
            for line in wrap_text(
                summary_text,
                inner_w,
                13.0,
                max_s,
            ) {
                self.draw_text(
                    inner_x,
                    cy + 13.0,
                    &line,
                    13.0,
                    subtle,
                    "400",
                    subtle_op,
                    false,
                    "start",
                );
                cy += 19.5;
            }
            cy += gap;
        }

        if !details.is_empty() {
            self.draw_inline_fields(
                inner_x,
                cy,
                inner_w,
                &details,
                fg,
                colored_card,
            );
            cy += 24.0 + gap;
        }

        let source = primary_source_label(&item.content);
        if !status.is_empty() || source.is_some() {
            let footer_y = (rect.bottom() - 32.0).max(cy);
            if !status.is_empty() {
                self.draw_inline_fields(
                    inner_x,
                    footer_y,
                    inner_w * 0.65,
                    &status,
                    fg,
                    colored_card,
                );
            }
            if let Some(src) = source {
                let s = truncate_line(&src, inner_w * 0.45, 12.0);
                self.draw_text(
                    rect.right() - 17.0,
                    footer_y + 13.0,
                    &s,
                    12.0,
                    subtle,
                    "500",
                    subtle_op,
                    false,
                    "end",
                );
            }
        }
    }

    fn draw_inline_fields(
        &mut self,
        x: f64,
        y: f64,
        max_w: f64,
        fields: &[&CardField],
        fg: &'static str,
        colored_card: bool,
    ) {
        let p = self.palette;
        let mut cx = x;
        let limit = x + max_w;
        for field in fields {
            let shown = if field.short_value.is_empty() {
                &field.value
            } else {
                &field.short_value
            };
            let tone = field_tone_color(
                &field.tone,
                fg,
                colored_card,
                p,
            );
            let remaining = (limit - cx).max(0.0);
            if remaining < 24.0 {
                break;
            }
            match field.kind.as_str() {
                "badge" => {
                    let lbl = truncate_line(
                        shown,
                        (remaining - 16.0).max(16.0),
                        11.5,
                    );
                    let bw = measure_text_px(&lbl, 11.5) * 1.08 + 14.0;
                    let _ = writeln!(
                        self.buf,
                        r#"<rect x="{cx:.1}" y="{y:.1}" width="{bw:.1}" height="19" rx="5" fill="{tone}" fill-opacity="0.12"/>"#
                    );
                    self.draw_text(
                        cx + 7.0,
                        y + 13.0,
                        &lbl,
                        11.0,
                        tone,
                        "700",
                        1.0,
                        false,
                        "start",
                    );
                    cx += bw + 7.0;
                }
                "status" => {
                    let _ = writeln!(
                        self.buf,
                        r#"<circle cx="{:.1}" cy="{:.1}" r="3.5" fill="{tone}"/>"#,
                        cx + 4.0,
                        y + 9.5,
                    );
                    let lbl = truncate_line(
                        shown,
                        (remaining - 16.0).max(16.0),
                        13.0,
                    );
                    self.draw_text(
                        cx + 12.0,
                        y + 13.5,
                        &lbl,
                        13.0,
                        tone,
                        "500",
                        1.0,
                        false,
                        "start",
                    );
                    cx += 12.0 + measure_text_px(&lbl, 13.0) + 10.0;
                }
                "code" => {
                    let lbl = truncate_line(shown, remaining, 12.0);
                    self.draw_text(
                        cx,
                        y + 13.5,
                        &lbl,
                        12.0,
                        tone,
                        "500",
                        1.0,
                        true,
                        "start",
                    );
                    cx += measure_text_px(&lbl, 12.0) + 9.0;
                }
                _ => {
                    let lbl = truncate_line(shown, remaining, 13.0);
                    self.draw_text(
                        cx,
                        y + 13.5,
                        &lbl,
                        13.0,
                        tone,
                        "500",
                        1.0,
                        false,
                        "start",
                    );
                    cx += measure_text_px(&lbl, 13.0) + 9.0;
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_field_value(
        &mut self,
        x: f64,
        y: f64,
        max_w: f64,
        field: &CardField,
        shown: &str,
        tone: &'static str,
        auto_h: bool,
    ) -> usize {
        match field.kind.as_str() {
            "badge" => {
                let lbl = truncate_line(
                    shown,
                    (max_w - 18.0).max(20.0),
                    12.5,
                );
                let bw = measure_text_px(&lbl, 12.5) * 1.08 + 16.0;
                let _ = writeln!(
                    self.buf,
                    r#"<rect x="{x:.1}" y="{:.1}" width="{bw:.1}" height="21" rx="6" fill="{tone}" fill-opacity="0.12"/>"#,
                    y + 1.0,
                );
                self.draw_text(
                    x + 8.0,
                    y + 15.0,
                    &lbl,
                    12.0,
                    tone,
                    "600",
                    1.0,
                    false,
                    "start",
                );
                1
            }
            "status" => {
                let _ = writeln!(
                    self.buf,
                    r#"<circle cx="{:.1}" cy="{:.1}" r="3.5" fill="{tone}"/>"#,
                    x + 4.0,
                    y + 10.5,
                );
                let lbl = truncate_line(
                    shown,
                    (max_w - 14.0).max(20.0),
                    13.0,
                );
                self.draw_text(
                    x + 13.0,
                    y + 14.5,
                    &lbl,
                    13.0,
                    tone,
                    "500",
                    1.0,
                    false,
                    "start",
                );
                1
            }
            "solid" | "dashed" => {
                let dash = if field.kind == "dashed" {
                    r#" stroke-dasharray="6 4""#
                } else {
                    ""
                };
                let _ = writeln!(
                    self.buf,
                    r#"<line x1="{x:.1}" y1="{:.1}" x2="{:.1}" y2="{:.1}" stroke="{tone}" stroke-width="2"{dash}/>"#,
                    y + 10.5,
                    x + 30.0,
                    y + 10.5,
                );
                let lbl = truncate_line(
                    shown,
                    (max_w - 38.0).max(20.0),
                    13.0,
                );
                self.draw_text(
                    x + 37.0,
                    y + 14.5,
                    &lbl,
                    13.0,
                    tone,
                    "500",
                    1.0,
                    false,
                    "start",
                );
                1
            }
            "code" => {
                let lines = if auto_h {
                    wrap_text(shown, max_w, 12.0, Some(8))
                } else {
                    vec![truncate_line(shown, max_w, 12.0)]
                };
                for (idx, l) in lines.iter().enumerate() {
                    self.draw_text(
                        x,
                        y + 14.5 + idx as f64 * 18.0,
                        l,
                        12.0,
                        tone,
                        "500",
                        1.0,
                        true,
                        "start",
                    );
                }
                lines.len().max(1)
            }
            _ => {
                let lines = if auto_h {
                    wrap_text(shown, max_w, 13.0, Some(8))
                } else {
                    vec![truncate_line(shown, max_w, 13.0)]
                };
                for (idx, l) in lines.iter().enumerate() {
                    self.draw_text(
                        x,
                        y + 14.5 + idx as f64 * 19.0,
                        l,
                        13.0,
                        tone,
                        "500",
                        1.0,
                        false,
                        "start",
                    );
                }
                lines.len().max(1)
            }
        }
    }

    fn draw_list_or_columns(&mut self, rect: Rect, item: &Item) {
        let p = self.palette;
        let is_columns = item.kind == "columns";
        let mut top_y = rect.y;

        if is_columns && !item.content.title.is_empty() {
            let lbl = truncate_line(
                &item.content.title,
                (rect.width - 36.0).max(40.0),
                18.0,
            );
            self.draw_text(
                rect.x + 18.0,
                rect.y + 30.0,
                &lbl,
                18.0,
                p.ink,
                "600",
                1.0,
                false,
                "start",
            );
            top_y += 38.0;
        }

        let columns: Vec<(
            String,
            &[mind_domain::BlockRow],
        )> = if is_columns {
            item.content
                .columns
                .iter()
                .enumerate()
                .map(|(i, c)| {
                    let title = if c.title.is_empty() {
                        format!("Column {}", i + 1)
                    } else {
                        c.title.clone()
                    };
                    (title, c.rows.as_slice())
                })
                .collect()
        } else {
            let title = if item.content.title.is_empty() {
                "List".into()
            } else {
                item.content.title.clone()
            };
            vec![(
                title,
                item.content.rows.as_slice(),
            )]
        };

        let col_count = columns.len().max(1);
        let col_w = rect.width / col_count as f64;

        for (ci, (title, rows)) in columns.iter().enumerate() {
            let cx = rect.x + ci as f64 * col_w;
            if ci > 0 {
                let _ = writeln!(
                    self.buf,
                    r#"<line x1="{cx:.1}" y1="{top_y:.1}" x2="{cx:.1}" y2="{:.1}" stroke="{}" stroke-width="1"/>"#,
                    rect.bottom(),
                    p.line,
                );
            }
            let header_w = (col_w - 54.0).max(32.0);
            let h_lbl = truncate_line(title, header_w, 16.0);
            self.draw_text(
                cx + 17.0,
                top_y + 28.0,
                &h_lbl,
                16.0,
                p.ink,
                "600",
                1.0,
                false,
                "start",
            );

            let cnt = rows.len().to_string();
            let cw = (measure_text_px(&cnt, 11.0) + 12.0).max(20.0);
            let _ = writeln!(
                self.buf,
                r#"<rect x="{:.1}" y="{:.1}" width="{cw:.1}" height="18" rx="6" fill="{}"/>"#,
                cx + col_w - 14.0 - cw,
                top_y + 14.0,
                p.soft,
            );
            self.draw_text(
                cx + col_w - 14.0 - cw / 2.0,
                top_y + 26.5,
                &cnt,
                11.0,
                p.subtle,
                "500",
                1.0,
                false,
                "middle",
            );

            let mut ry = top_y + 44.0;
            for (ri, row) in rows.iter().enumerate() {
                if ry + 18.0 > rect.bottom() - 4.0 {
                    break;
                }
                if ri > 0 {
                    let _ = writeln!(
                        self.buf,
                        r#"<line x1="{:.1}" y1="{ry:.1}" x2="{:.1}" y2="{ry:.1}" stroke="{}" stroke-width="1"/>"#,
                        cx + 12.0,
                        cx + col_w - 12.0,
                        p.line,
                    );
                }
                let r_lbl = truncate_line(
                    &row.label,
                    (col_w - 40.0).max(24.0),
                    13.0,
                );
                self.draw_text(
                    cx + 18.0,
                    ry + 23.0,
                    &r_lbl,
                    13.0,
                    p.ink,
                    "400",
                    1.0,
                    false,
                    "start",
                );
                if !row.url.is_empty() || row.target().is_some() {
                    let glyph = if !row.url.is_empty() { "↗" } else { "›" };
                    self.draw_text(
                        cx + col_w - 18.0,
                        ry + 23.0,
                        glyph,
                        14.0,
                        p.subtle,
                        "500",
                        1.0,
                        false,
                        "end",
                    );
                }
                ry += 37.0;
            }
        }
    }

    fn draw_embedded_image(
        &mut self,
        rect: Rect,
        image: Option<&EmbeddedImage>,
        aspect: &str,
    ) {
        if let Some(img) = image {
            let _ = writeln!(
                self.buf,
                r#"<image x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" preserveAspectRatio="{aspect}" href="data:{};base64,{}"/>"#,
                rect.x, rect.y, rect.width, rect.height, img.media_type, img.base64,
            );
        } else {
            let p = self.palette;
            let _ = writeln!(
                self.buf,
                r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" fill="{}"/>"#,
                rect.x, rect.y, rect.width, rect.height, p.soft,
            );
            self.draw_text(
                rect.center_x(),
                rect.center_y() + 4.0,
                "Image",
                13.0,
                p.subtle,
                "500",
                1.0,
                false,
                "middle",
            );
        }
    }

    fn draw_card_badges(&mut self, rect: Rect, item: &Item) {
        let p = self.palette;
        if item.open_actions > 0 {
            let text = item.open_actions.to_string();
            let bw = (measure_text_px(&text, 12.0) + 22.0).max(32.0);
            let bx = rect.right() - 12.0 - bw;
            let by = rect.y - 11.0;
            let _ = writeln!(
                self.buf,
                r#"<rect x="{bx:.1}" y="{by:.1}" width="{bw:.1}" height="23" rx="11.5" fill="{}" stroke="{}" stroke-width="1"/>"#,
                p.surface, p.danger,
            );
            self.draw_text(
                bx + bw / 2.0,
                by + 15.5,
                &format!("! {text}"),
                12.0,
                p.danger,
                "700",
                1.0,
                false,
                "middle",
            );
        }
        if item.visibility != "workspace" {
            let _ = writeln!(
                self.buf,
                r#"<circle cx="{:.1}" cy="{:.1}" r="5" fill="{}" opacity="0.5"/>"#,
                rect.right() - 15.0,
                rect.y + 15.0,
                p.subtle,
            );
        }
    }

    fn draw_edge(&mut self, edge: &Connection, route: crate::layout::EdgeRoute) {
        let p = self.palette;
        let color = if edge.semantic {
            p.semantic_edge
        } else {
            p.muted_edge
        };
        let (c1, c2) = bezier_controls(route);
        let dash = if edge.semantic {
            ""
        } else {
            r#" stroke-dasharray="6 5""#
        };

        let _ = writeln!(
            self.buf,
            r#"<path d="M{:.1},{:.1} C{:.1},{:.1} {:.1},{:.1} {:.1},{:.1}" fill="none" stroke="{color}" stroke-width="2"{dash}/>"#,
            route.start.0, route.start.1, c1.0, c1.1, c2.0, c2.1, route.end.0, route.end.1,
        );

        // Arrowhead pointing into target along incoming side direction.
        let (ax, ay) = route.end;
        let (dx, dy) = match route.target_side {
            Side::Left => (-1.0, 0.0),
            Side::Right => (1.0, 0.0),
            Side::Top => (0.0, -1.0),
            Side::Bottom => (0.0, 1.0),
        };
        let px = -dy;
        let py = dx;
        let len = 10.0;
        let half_w = 5.0;
        let p1 = (
            ax + dx * len + px * half_w,
            ay + dy * len + py * half_w,
        );
        let p2 = (
            ax + dx * len - px * half_w,
            ay + dy * len - py * half_w,
        );
        let _ = writeln!(
            self.buf,
            r#"<polygon points="{ax:.1},{ay:.1} {:.1},{:.1} {:.1},{:.1}" fill="{color}"/>"#,
            p1.0, p1.1, p2.0, p2.1,
        );
    }

    fn draw_edge_label(&mut self, edge: &Connection, route: crate::layout::EdgeRoute) {
        if edge.label.is_empty() {
            return;
        }
        let p = self.palette;
        let (c1, c2) = bezier_controls(route);
        let (mx, my) = eval_bezier(
            route.start,
            c1,
            c2,
            route.end,
            0.5,
        );
        let label = truncate_line(&edge.label, 220.0, 11.0);
        let w = measure_text_px(&label, 11.0) + 16.0;
        let h = 22.0;
        let _ = writeln!(
            self.buf,
            r#"<rect x="{:.1}" y="{:.1}" width="{w:.1}" height="{h:.1}" rx="6" fill="{}" stroke="{}" stroke-width="1"/>"#,
            mx - w / 2.0,
            my - h / 2.0,
            p.surface,
            p.line,
        );
        self.draw_text(
            mx,
            my + 4.0,
            &label,
            11.0,
            p.subtle,
            "500",
            1.0,
            false,
            "middle",
        );
    }

    fn draw_diagnostics(
        &mut self,
        diagnostics: &BoardDiagnostics,
        rects: &HashMap<&str, Rect>,
    ) {
        let danger = "#dc2626";
        let warn = "#d97706";

        for warning in &diagnostics.warnings {
            match warning.code {
                "card_overlap" if warning.placements.len() >= 2 => {
                    if let (Some(&a), Some(&b)) = (
                        rects.get(warning.placements[0].as_str()),
                        rects.get(warning.placements[1].as_str()),
                    ) {
                        let ox1 = a.x.max(b.x);
                        let oy1 = a.y.max(b.y);
                        let ox2 = a.right().min(b.right());
                        let oy2 = a.bottom().min(b.bottom());
                        if ox2 > ox1 && oy2 > oy1 {
                            let _ = writeln!(
                                self.buf,
                                r#"<rect x="{ox1:.1}" y="{oy1:.1}" width="{:.1}" height="{:.1}" fill="{danger}" fill-opacity="0.22" stroke="{danger}" stroke-width="2" stroke-dasharray="5 3"/>"#,
                                ox2 - ox1,
                                oy2 - oy1,
                            );
                            self.draw_diag_pill(
                                (ox1 + ox2) / 2.0,
                                (oy1 + oy2) / 2.0,
                                "OVERLAP",
                                danger,
                            );
                        }
                    }
                }
                "frame_overflow" | "tab_view_overflow" if warning.placements.len() >= 2 => {
                    if let Some(&child) = rects.get(warning.placements[1].as_str()) {
                        let _ = writeln!(
                            self.buf,
                            r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" rx="12" fill="none" stroke="{danger}" stroke-width="2.5" stroke-dasharray="6 4"/>"#,
                            child.x - 2.0,
                            child.y - 2.0,
                            child.width + 4.0,
                            child.height + 4.0,
                        );
                        self.draw_diag_pill(
                            child.center_x(),
                            child.bottom(),
                            "OVERFLOW",
                            danger,
                        );
                    }
                }
                "content_clipped" if !warning.placements.is_empty() => {
                    if let Some(&card) = rects.get(warning.placements[0].as_str()) {
                        let _ = writeln!(
                            self.buf,
                            r#"<line x1="{:.1}" y1="{:.1}" x2="{:.1}" y2="{:.1}" stroke="{warn}" stroke-width="3" stroke-dasharray="6 3"/>"#,
                            card.x + 8.0,
                            card.bottom(),
                            card.right() - 8.0,
                            card.bottom(),
                        );
                        self.draw_diag_pill(
                            card.right() - 36.0,
                            card.bottom() - 12.0,
                            "CLIPPED",
                            warn,
                        );
                    }
                }
                "backwards_edge" if warning.placements.len() >= 2 => {
                    if let (Some(&s), Some(&t)) = (
                        rects.get(warning.placements[0].as_str()),
                        rects.get(warning.placements[1].as_str()),
                    ) {
                        self.draw_diag_pill(
                            (s.center_x() + t.center_x()) / 2.0,
                            (s.center_y() + t.center_y()) / 2.0 - 16.0,
                            "BACKWARDS EDGE",
                            danger,
                        );
                    }
                }
                _ => {}
            }
        }
    }

    fn draw_diag_pill(&mut self, cx: f64, cy: f64, label: &str, color: &str) {
        let w = measure_text_px(label, 10.0) + 14.0;
        let h = 18.0;
        let _ = writeln!(
            self.buf,
            r#"<rect x="{:.1}" y="{:.1}" width="{w:.1}" height="{h:.1}" rx="5" fill="{color}"/>"#,
            cx - w / 2.0,
            cy - h / 2.0,
        );
        self.draw_text(
            cx,
            cy + 3.5,
            label,
            10.0,
            "#ffffff",
            "700",
            1.0,
            false,
            "middle",
        );
    }

    fn finish(self, viewport: Rect, pixel_w: u32, pixel_h: u32, scale: f64) -> String {
        let p = self.palette;
        let mut svg = String::with_capacity(self.buf.len() + self.defs.len() + 1024);
        let _ = writeln!(
            svg,
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="{pixel_w}" height="{pixel_h}" viewBox="{:.2} {:.2} {:.2} {:.2}">"#,
            viewport.x, viewport.y, viewport.width, viewport.height,
        );
        let _ = writeln!(svg, "<defs>");
        if 24.0 * scale >= 5.0 {
            let _ = writeln!(
                svg,
                r#"<pattern id="mind-dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="1.2" fill="{}"/></pattern>"#,
                p.dots,
            );
        }
        svg.push_str(&self.defs);
        let _ = writeln!(svg, "</defs>");
        let _ = writeln!(
            svg,
            r#"<rect x="{:.2}" y="{:.2}" width="{:.2}" height="{:.2}" fill="{}"/>"#,
            viewport.x, viewport.y, viewport.width, viewport.height, p.canvas,
        );
        if 24.0 * scale >= 5.0 {
            let _ = writeln!(
                svg,
                r#"<rect x="{:.2}" y="{:.2}" width="{:.2}" height="{:.2}" fill="url(#mind-dots)"/>"#,
                viewport.x, viewport.y, viewport.width, viewport.height,
            );
        }
        svg.push_str(&self.buf);
        svg.push_str("</svg>");
        svg
    }
}

pub fn render_board_sync(input: BoardRenderInput) -> Result<RenderOutput> {
    let BoardRenderInput {
        board,
        previews,
        images,
        frame_id,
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
    let items: HashMap<&str, &Item> = board
        .items
        .iter()
        .map(|item| (item.id.as_str(), item))
        .collect();

    // Determine active tab per tab_view.
    let mut active_tabs: HashMap<&str, &str> = HashMap::new();
    for place in board.layout.placements.values() {
        if !place.tabs.is_empty() {
            active_tabs.insert(
                place.id.as_str(),
                active_tab_for(place, &tab_selections),
            );
        }
    }

    // Filter to visible placements (matching frontend visibleTabs).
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

    // Optional frame focus.
    let mut focused_frame: Option<&Placement> = None;
    let viewport = if let Some(ref target_frame) = frame_id {
        let frame = visible_places
            .iter()
            .copied()
            .find(|place| place.item_id == *target_frame || place.id == *target_frame)
            .ok_or(Error::NotFound)?;
        focused_frame = Some(frame);
        let f_rect = rects[frame.id.as_str()];

        let mut min_x = f_rect.x;
        let mut min_y = f_rect.y;
        let mut max_x = f_rect.right();
        let mut max_y = f_rect.bottom();

        // Include grouped children and any overlapping card so overflows remain visible!
        for place in &visible_places {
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

        Rect {
            x: min_x - VIEWPORT_PADDING,
            y: min_y - VIEWPORT_PADDING,
            width: (max_x - min_x + VIEWPORT_PADDING * 2.0).max(160.0),
            height: (max_y - min_y + VIEWPORT_PADDING * 2.0).max(120.0),
        }
    } else if visible_places.is_empty() {
        Rect {
            x: 0.0,
            y: 0.0,
            width: 640.0,
            height: 360.0,
        }
    } else {
        let mut min_x = f64::INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut max_y = f64::NEG_INFINITY;

        for place in &visible_places {
            let r = rects[place.id.as_str()];
            min_x = min_x.min(r.x);
            min_y = min_y.min(r.y);
            max_x = max_x.max(r.right());
            max_y = max_y.max(r.bottom());
        }

        Rect {
            x: min_x - VIEWPORT_PADDING,
            y: min_y - VIEWPORT_PADDING,
            width: (max_x - min_x + VIEWPORT_PADDING * 2.0).max(160.0),
            height: (max_y - min_y + VIEWPORT_PADDING * 2.0).max(120.0),
        }
    };

    // Keep only placements that intersect the viewport (important when focusing a single frame).
    visible_places.retain(|place| {
        let r = rects[place.id.as_str()];
        let (ox, oy) = viewport.intersection_dims(r);
        ox > 0.0 && oy > 0.0
    });

    // Sort by (layer, id) so containers render behind cards.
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
    let rendered_ids: HashSet<&str> = visible_places
        .iter()
        .map(|p| p.id.as_str())
        .collect();

    let mut visible_edges: Vec<&Connection> = board
        .layout
        .connections
        .values()
        .filter(|edge| {
            !hidden.contains(edge.source.as_str())
                && !hidden.contains(edge.target.as_str())
                && (rendered_ids.contains(edge.source.as_str())
                    || rendered_ids.contains(edge.target.as_str()))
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

    let (pixel_w, pixel_h, scale) = compute_pixel_size(viewport, width, 2.0);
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
                writer.draw_card(
                    rects[place.id.as_str()],
                    place,
                    item,
                    previews.get(&item.id),
                    images.get(&item.asset_id),
                    active_tabs.get(place.id.as_str()).copied(),
                );
            }
        }

        // 2. Edges
        let routed_edges: Vec<(
            &Connection,
            crate::layout::EdgeRoute,
        )> = visible_edges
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
                writer.draw_card(
                    rects[place.id.as_str()],
                    place,
                    item,
                    previews.get(&item.id),
                    images.get(&item.asset_id),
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
    let png = rasterize_svg(&svg, pixel_w, pixel_h)?;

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

pub fn render_item_sync(input: ItemRenderInput) -> Result<RenderOutput> {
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
        tab_id: String::new(),
        layer: default_layer(&item.kind),
    };

    let (pixel_w, pixel_h, scale) = compute_pixel_size(
        viewport,
        output_width
            .or_else(|| Some(((viewport.width * 2.0).round() as u32).clamp(360, 1200))),
        2.5,
    );

    let mut writer = SvgWriter::new(palette);
    writer.draw_card(
        rect,
        &place,
        &item,
        preview.as_ref(),
        image.as_ref(),
        None,
    );
    let svg = writer.finish(
        viewport, pixel_w, pixel_h, scale,
    );
    let png = rasterize_svg(&svg, pixel_w, pixel_h)?;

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
    use mind_domain::{CardField, Layout};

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
            has_diff: false,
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

        let out = render_board_sync(BoardRenderInput {
            board,
            previews: BTreeMap::new(),
            images: HashMap::new(),
            frame_id: Some("f1".into()),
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
        let out = render_item_sync(ItemRenderInput {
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
}
