use mind_domain::{Content, Error, Item, Result};

use crate::geometry::has_primary_source;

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

    pub(crate) fn palette(self) -> Palette {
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
pub(crate) struct Palette {
    pub canvas: &'static str,
    pub dots: &'static str,
    pub surface: &'static str,
    pub ink: &'static str,
    pub subtle: &'static str,
    pub line: &'static str,
    pub line_strong: &'static str,
    pub soft: &'static str,
    pub blue: &'static str,
    pub wash: &'static str,
    pub danger: &'static str,
    pub semantic_edge: &'static str,
    pub muted_edge: &'static str,
    pub tone_green: &'static str,
    pub tone_blue: &'static str,
    pub tone_red: &'static str,
    pub card_border: &'static str,
    pub card_border_opacity: f64,
    pub frame_fill_opacity: f64,
    pub tab_view_fill_opacity: f64,
    pub shadow_opacity: f64,
}

pub(crate) fn escape_xml(input: &str) -> String {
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

pub(crate) fn card_colors(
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

pub(crate) fn field_tone_color(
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

pub(crate) fn item_title(item: &Item) -> String {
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

pub(crate) fn primary_source_label(content: &Content) -> Option<String> {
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

pub(crate) fn valid_svg_path(path: &str) -> bool {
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

pub(crate) fn parse_view_box(box_str: &str) -> Option<(f64, f64, f64, f64)> {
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
