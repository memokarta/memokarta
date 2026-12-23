use std::collections::{BTreeMap, HashMap};

use mind_domain::{Board, CardField, Connection, Content, Item, Placement};
use serde::Serialize;

const MAX_WARNINGS: usize = 25;
const FRAME_HEADER_HEIGHT: f64 = 44.0;
const TAB_VIEW_HEADER_HEIGHT: f64 = 48.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub(crate) fn right(self) -> f64 {
        self.x + self.width
    }

    pub(crate) fn bottom(self) -> f64 {
        self.y + self.height
    }

    pub(crate) fn center_x(self) -> f64 {
        self.x + self.width / 2.0
    }

    pub(crate) fn center_y(self) -> f64 {
        self.y + self.height / 2.0
    }

    pub(crate) fn intersection_dims(self, other: Rect) -> (f64, f64) {
        let ox = (self.right().min(other.right()) - self.x.max(other.x)).max(0.0);
        let oy = (self.bottom().min(other.bottom()) - self.y.max(other.y)).max(0.0);
        (ox, oy)
    }

    pub(crate) fn contains_point(self, px: f64, py: f64) -> bool {
        px >= self.x && px <= self.right() && py >= self.y && py <= self.bottom()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Side {
    Left,
    Right,
    Top,
    Bottom,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct EdgeRoute {
    pub source_side: Side,
    pub target_side: Side,
    pub start: (f64, f64),
    pub end: (f64, f64),
    pub fixed_ports: bool,
    pub is_reverse_x: bool,
    pub gap: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub(crate) struct LayoutWarning {
    pub code: &'static str,
    pub severity: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub placements: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub connections: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct BoardDiagnostics {
    pub estimated_heights: BTreeMap<String, f64>,
    pub warnings: Vec<LayoutWarning>,
}

pub(crate) fn is_container(kind: &str) -> bool {
    matches!(
        kind,
        "frame" | "column" | "tab_view"
    )
}

pub(crate) fn default_layer(kind: &str) -> i32 {
    if is_container(kind) { -1 } else { 0 }
}

pub(crate) fn display_of_parts(
    kind: &str,
    content: &Content,
    has_master: bool,
) -> Option<&'static str> {
    let display = content
        .properties
        .get("display")
        .map(String::as_str);

    match (kind, display) {
        ("record" | "note" | "derivative", Some("compact")) => return Some("compact"),
        ("document", Some("summary")) => return Some("summary"),
        ("image", Some("cover")) => return Some("cover"),
        ("image", Some("preview")) => return Some("preview"),
        ("bookmark", Some("destination")) => return Some("destination"),
        _ => {}
    }

    let structured = !content.fields.is_empty() || !content.url.is_empty();
    if has_master || (structured && matches!(kind, "note" | "record")) {
        return Some("composed");
    }

    None
}

pub(crate) fn display_of(item: &Item) -> Option<&'static str> {
    display_of_parts(
        &item.kind,
        &item.content,
        item.master.is_some(),
    )
}

pub(crate) fn visible_fields(content: &Content) -> Vec<&CardField> {
    if content.composition.is_empty() {
        return content.fields.iter().collect();
    }

    let map: HashMap<&str, &CardField> = content
        .fields
        .iter()
        .map(|field| (field.name.as_str(), field))
        .collect();

    content
        .composition
        .iter()
        .filter_map(|name| map.get(name.as_str()).copied())
        .collect()
}

pub(crate) fn has_primary_source(content: &Content) -> bool {
    let url = content.url.trim();
    url.starts_with("http://") || url.starts_with("https://")
}

/// Approximate advance width of a single Unicode scalar relative to font_size.
fn char_width_em(ch: char) -> f64 {
    match ch {
        ' ' => 0.28,
        'i' | 'l' | 'I' | '!' | '|' | '.' | ',' | ':' | ';' | '\'' | '`' => 0.30,
        'f' | 'j' | 'r' | 't' | '(' | ')' | '[' | ']' | '-' | '/' => 0.38,
        'm' | 'w' | 'M' | 'W' | '@' | '%' | 'Ж' | 'Ш' | 'Щ' | 'Ю' | 'Ф' | 'ж' | 'ш'
        | 'щ' => 0.86,
        'A'..='Z' | 'А'..='Я' | 'Ё' => 0.68,
        'а'..='я' | 'ё' => 0.60,
        c if c as u32 >= 0x2E80 => 1.0,
        _ => 0.56,
    }
}

pub(crate) fn measure_text_px(text: &str, font_size: f64) -> f64 {
    text.chars().map(char_width_em).sum::<f64>() * font_size
}

pub(crate) fn truncate_line(text: &str, max_width: f64, font_size: f64) -> String {
    if measure_text_px(text, font_size) <= max_width {
        return text.to_owned();
    }

    let ellipsis = "…";
    let budget = (max_width - measure_text_px(ellipsis, font_size)).max(0.0);
    let mut out = String::new();
    let mut used = 0.0;

    for ch in text.chars() {
        let w = char_width_em(ch) * font_size;
        if used + w > budget {
            break;
        }
        out.push(ch);
        used += w;
    }

    let trimmed = out.trim_end();
    if trimmed.is_empty() {
        ellipsis.to_owned()
    } else {
        format!("{trimmed}{ellipsis}")
    }
}

/// Wrap text into visual lines matching CSS `white-space: pre-wrap; overflow-wrap: anywhere`.
pub(crate) fn wrap_text(
    text: &str,
    max_width: f64,
    font_size: f64,
    max_lines: Option<usize>,
) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }

    let max_width = max_width.max(font_size * 2.0);
    let space_w = char_width_em(' ') * font_size;
    let mut lines: Vec<String> = Vec::new();
    let mut truncated = false;

    'paragraphs: for paragraph in text.split('\n') {
        if paragraph.is_empty() {
            lines.push(String::new());
            if let Some(limit) = max_lines
                && lines.len() >= limit
            {
                truncated = true;
                break;
            }
            continue;
        }

        let mut current = String::new();
        let mut current_w = 0.0;

        // Split on spaces, and also allow wrapping after hyphens like CSS word wrapping.
        let mut tokens: Vec<(&str, bool)> = Vec::new();
        for (wi, word) in paragraph.split(' ').enumerate() {
            let mut start = 0;
            let mut first_part = true;
            for (idx, ch) in word.char_indices() {
                if ch == '-' && idx + 1 < word.len() {
                    let end = idx + 1;
                    tokens.push((
                        &word[start..end],
                        wi > 0 && first_part,
                    ));
                    start = end;
                    first_part = false;
                }
            }
            tokens.push((
                &word[start..],
                wi > 0 && first_part,
            ));
        }

        for (word, needs_space) in tokens {
            let word_w = measure_text_px(word, font_size);
            let sep_w = if needs_space { space_w } else { 0.0 };

            if current.is_empty() {
                if word_w <= max_width {
                    current.push_str(word);
                    current_w = word_w;
                } else {
                    for ch in word.chars() {
                        let cw = char_width_em(ch) * font_size;
                        if !current.is_empty() && current_w + cw > max_width {
                            lines.push(std::mem::take(&mut current));
                            current_w = 0.0;
                            if let Some(limit) = max_lines
                                && lines.len() >= limit
                            {
                                truncated = true;
                                break 'paragraphs;
                            }
                        }
                        current.push(ch);
                        current_w += cw;
                    }
                }
            } else if current_w + sep_w + word_w <= max_width {
                if needs_space {
                    current.push(' ');
                }
                current.push_str(word);
                current_w += sep_w + word_w;
            } else {
                lines.push(std::mem::take(&mut current));
                current_w = 0.0;
                if let Some(limit) = max_lines
                    && lines.len() >= limit
                {
                    truncated = true;
                    break 'paragraphs;
                }

                if word_w <= max_width {
                    current.push_str(word);
                    current_w = word_w;
                } else {
                    for ch in word.chars() {
                        let cw = char_width_em(ch) * font_size;
                        if !current.is_empty() && current_w + cw > max_width {
                            lines.push(std::mem::take(&mut current));
                            current_w = 0.0;
                            if let Some(limit) = max_lines
                                && lines.len() >= limit
                            {
                                truncated = true;
                                break 'paragraphs;
                            }
                        }
                        current.push(ch);
                        current_w += cw;
                    }
                }
            }
        }

        lines.push(current);
        if let Some(limit) = max_lines
            && lines.len() >= limit
        {
            // Check if there is still more text in remaining paragraphs.
            truncated = true;
            break;
        }
    }

    if truncated
        && let Some(limit) = max_lines
        && lines.len() == limit
    {
        let total_chars: usize = lines.iter().map(|line| line.len()).sum();
        if total_chars < text.len()
            && let Some(last) = lines.last_mut()
            && !last.ends_with('…')
        {
            *last = truncate_line(
                &format!("{last}…"),
                max_width,
                font_size,
            );
        }
    }

    lines
}

pub(crate) fn default_width(kind: &str, content: &Content) -> f64 {
    let display = display_of_parts(
        kind,
        content,
        kind == "derivative",
    );

    match (kind, display) {
        ("tab_view", _) => 640.0,
        ("frame", _) => 620.0,
        ("column", _) => 304.0,
        ("tabs", _) => {
            let width = content
                .rows
                .iter()
                .map(|row| row.label.chars().count() * 9 + 38)
                .sum::<usize>();
            width.clamp(320, 1600) as f64
        }
        ("list", _) => 340.0,
        ("columns", _) => 340.0 * content.columns.len().max(2) as f64,
        ("record" | "note" | "derivative", Some("compact" | "composed")) => 320.0,
        ("derivative", _) => 320.0,
        ("document", Some("summary")) => 480.0,
        ("document", _) => 280.0,
        ("bookmark", Some("destination")) => 160.0,
        ("bookmark", _) => 300.0,
        ("image", Some("cover")) => 260.0,
        ("image", Some("preview")) => 320.0,
        ("image", _) => 300.0,
        ("collection", _) => 284.0,
        ("board", _) => 226.0,
        ("shape", _) => 162.0,
        ("drawing", _) => 200.0,
        _ => 252.0,
    }
}

fn list_height(rows: usize) -> f64 {
    (64.0 + rows as f64 * 40.0).max(156.0)
}

pub(crate) fn estimate_height(
    kind: &str,
    content: &Content,
    has_master: bool,
    width: f64,
    auto_height: bool,
) -> f64 {
    let display = display_of_parts(kind, content, has_master);

    match (kind, display) {
        ("tab_view", _) => 418.0,
        ("frame", _) => 418.0,
        ("column", _) => 520.0,
        ("tabs", _) => 48.0,
        ("list", _) => list_height(content.rows.len()),
        ("columns", _) => {
            let rows = content
                .columns
                .iter()
                .map(|column| column.rows.len())
                .max()
                .unwrap_or(0);
            let heading = if content.title.is_empty() { 0.0 } else { 40.0 };
            list_height(rows) + heading
        }
        ("record" | "note" | "derivative", Some("composed")) => {
            let inner_w = (width - 32.0).max(60.0);
            let mut blocks: Vec<f64> = Vec::new();

            if !content.title.is_empty() {
                let lines = if auto_height {
                    wrap_text(
                        &content.title,
                        (inner_w - 22.0).max(40.0),
                        16.0,
                        None,
                    )
                    .len()
                    .max(1)
                } else {
                    1
                };
                blocks.push(lines as f64 * 20.5);
            }

            if !content.text.is_empty() {
                let max_lines = if auto_height { None } else { Some(3) };
                let lines = wrap_text(
                    &content.text,
                    inner_w,
                    13.0,
                    max_lines,
                )
                .len()
                .max(1);
                blocks.push(lines as f64 * 19.0);
            }

            let fields = visible_fields(content);
            if !fields.is_empty() {
                let mut fields_h = 0.0;
                for (index, field) in fields.iter().enumerate() {
                    if index > 0 {
                        fields_h += 6.0;
                    }
                    let row_h = if auto_height {
                        let label_w = (inner_w * 0.32).max(48.0);
                        let cite_w = if field.source_url.is_empty() {
                            0.0
                        } else {
                            (inner_w * 0.28).min(96.0)
                        };
                        let val_w = (inner_w - label_w - cite_w - 18.0).max(64.0);
                        let label_lines = wrap_text(
                            &field.name,
                            label_w,
                            12.0,
                            None,
                        )
                        .len()
                        .max(1);
                        let shown = if field.short_value.is_empty() {
                            &field.value
                        } else {
                            &field.short_value
                        };
                        let val_lines = wrap_text(shown, val_w, 13.0, None).len().max(1);
                        let lines = label_lines.max(val_lines);
                        (lines as f64 * 19.0).max(23.0)
                    } else {
                        23.0
                    };
                    fields_h += row_h;
                }
                blocks.push(fields_h);
            }

            if has_master {
                blocks.push(20.0);
            }
            if has_primary_source(content) {
                blocks.push(20.0);
            }

            let content_h: f64 =
                blocks.iter().sum::<f64>() + (blocks.len().saturating_sub(1) as f64) * 8.0;
            (28.0 + content_h).max(if auto_height { 48.0 } else { 120.0 })
        }
        ("record" | "note" | "derivative" | "document", Some("compact" | "summary")) => {
            let inner_w = (width - 34.0).max(60.0);
            let gap = if auto_height { 12.0 } else { 10.0 };
            let mut blocks: Vec<f64> = Vec::new();

            let title_text = if content.title.is_empty() {
                kind
            } else {
                &content.title
            };
            let title_lines = if auto_height {
                wrap_text(
                    title_text,
                    (inner_w - 22.0).max(40.0),
                    16.0,
                    None,
                )
                .len()
                .max(1)
            } else {
                1
            };
            blocks.push(title_lines as f64 * 20.5);

            let visible = visible_fields(content);
            let has_status = visible
                .iter()
                .any(|field| field.kind == "status");
            let has_details = visible
                .iter()
                .any(|field| field.kind != "status");
            let summary_text = content
                .properties
                .get("summary")
                .map(String::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(&content.text);

            if (display == Some("summary") || !has_details) && !summary_text.is_empty() {
                let max_lines = if auto_height { None } else { Some(2) };
                let lines = wrap_text(
                    summary_text,
                    inner_w,
                    13.0,
                    max_lines,
                )
                .len()
                .max(1);
                blocks.push(lines as f64 * 19.5);
            }

            if has_details {
                blocks.push(24.0);
            }
            if has_status || has_primary_source(content) {
                blocks.push(22.0);
            }
            if has_master {
                blocks.push(20.0);
            }

            let content_h: f64 =
                blocks.iter().sum::<f64>() + (blocks.len().saturating_sub(1) as f64) * gap;
            let floor = match display {
                Some("summary") if !auto_height => 118.0,
                Some("compact") if !auto_height => 104.0,
                _ => 48.0,
            };
            (30.0 + content_h).max(floor)
        }
        ("note" | "record", None) => {
            let inner_w = (width - 36.0).max(60.0);
            let is_note = kind == "note";
            let title_size = if is_note { 19.0 } else { 17.0 };
            let title_lh = if is_note { 24.0 } else { 21.5 };
            let body_size = if is_note { 17.0 } else { 15.0 };
            let body_lh = if is_note { 24.5 } else { 23.2 };
            let mut blocks: Vec<f64> = Vec::new();

            if !content.title.is_empty() || content.text.is_empty() {
                let heading = if content.title.is_empty() {
                    kind
                } else {
                    &content.title
                };
                let lines = if auto_height {
                    wrap_text(
                        heading, inner_w, title_size, None,
                    )
                    .len()
                    .max(1)
                } else {
                    1
                };
                blocks.push(lines as f64 * title_lh);
            }

            if !content.text.is_empty() {
                let lines = wrap_text(
                    &content.text,
                    inner_w,
                    body_size,
                    None,
                )
                .len()
                .max(1);
                blocks.push(lines as f64 * body_lh);
            }

            let prop_count = content.properties.len().min(3);
            blocks.extend(std::iter::repeat_n(
                19.0, prop_count,
            ));

            if !content.tags.is_empty() {
                blocks.push(24.0);
            }

            let content_h: f64 =
                blocks.iter().sum::<f64>() + (blocks.len().saturating_sub(1) as f64) * 12.0;
            let floor = if auto_height { 48.0 } else { 196.0 };
            (36.0 + content_h).max(floor)
        }
        ("derivative", _) => 196.0,
        ("checklist", _) => {
            let count = content
                .text
                .lines()
                .filter(|line| !line.is_empty())
                .count();
            let title_h = 22.0;
            let rows_h = count as f64 * 22.0;
            let gaps = count as f64 * 12.0;
            (36.0 + title_h + rows_h + gaps).max(120.0)
        }
        ("text", _) => {
            let source = if content.text.is_empty() {
                &content.title
            } else {
                &content.text
            };
            let lines = wrap_text(
                source,
                width.max(60.0),
                26.0,
                None,
            )
            .len()
            .max(1);
            (lines as f64 * 33.0 + 8.0).max(48.0)
        }
        ("document", _) => {
            let inner_w = (width - 36.0).max(60.0);
            let text_h = if content.text.is_empty() {
                56.0
            } else {
                let lines = wrap_text(
                    &content.text,
                    inner_w,
                    15.0,
                    Some(6),
                )
                .len()
                .max(1);
                lines as f64 * 23.0
            };
            (36.0 + 40.0 + 12.0 + 22.0 + 12.0 + text_h).max(180.0)
        }
        ("bookmark", Some("destination")) => 40.0,
        ("bookmark", _) => 72.0,
        ("image", Some("cover")) => 420.0,
        ("image", Some("preview")) => 192.0,
        ("image", _) => 236.0,
        ("board", _) => 158.0,
        ("collection", _) => 170.0,
        ("file", _) => 112.0,
        ("shape", _) => 144.0,
        ("drawing", _) => 160.0,
        _ => 196.0,
    }
}

pub(crate) fn dimensions(kind: &str, content: &Content) -> (f64, f64) {
    let width = default_width(kind, content);
    let height = estimate_height(
        kind,
        content,
        kind == "derivative",
        width,
        false,
    )
    .ceil();
    (width, height)
}

pub(crate) fn is_auto_height_active(place: &Placement, item: &Item) -> bool {
    place.auto_height
        && matches!(
            item.kind.as_str(),
            "record" | "note" | "derivative"
        )
}

pub(crate) fn estimated_item_height(place: &Placement, item: &Item) -> f64 {
    estimate_height(
        &item.kind,
        &item.content,
        item.master.is_some(),
        place.width,
        is_auto_height_active(place, item),
    )
    .ceil()
}

pub(crate) fn effective_rect(place: &Placement, item: &Item) -> Rect {
    let height = if is_auto_height_active(place, item) {
        estimated_item_height(place, item)
    } else {
        place.height
    };
    Rect {
        x: place.x,
        y: place.y,
        width: place.width,
        height,
    }
}

/// Exact mirror of `frontend/src/features/board/blocks.ts`'s `coverGeometry`.
fn clamp_cover_offset(width: f64, height: f64, offset: f64) -> f64 {
    let header = 32.0_f64.min(height * 0.4);
    let radius = 28.0_f64
        .min(width / 2.0)
        .min((height - header) / 2.0);
    let top = (header + radius) / height;
    let bottom = 1.0 - radius / height;
    offset.clamp(top, bottom)
}

type CoverPortGroup<'a> = HashMap<&'a str, Vec<(&'a str, f64, Option<f64>)>>;

/// Precompute spread port offsets for `cover` images, matching `connectionPorts` in `blocks.ts`.
pub(crate) fn cover_port_offsets(
    rects: &HashMap<&str, Rect>,
    items: &HashMap<&str, &Item>,
    placements: &BTreeMap<String, Placement>,
    connections: &[&Connection],
) -> HashMap<(String, bool), f64> {
    let mut source_groups: CoverPortGroup<'_> = HashMap::new();
    let mut target_groups: CoverPortGroup<'_> = HashMap::new();

    for place in placements.values() {
        if let Some(item) = items.get(place.item_id.as_str())
            && display_of(item) == Some("cover")
        {
            source_groups.insert(place.id.as_str(), Vec::new());
            target_groups.insert(place.id.as_str(), Vec::new());
        }
    }

    for edge in connections {
        if let Some(group) = source_groups.get_mut(edge.source.as_str()) {
            let y = rects
                .get(edge.target.as_str())
                .map(|r| r.center_y())
                .unwrap_or(0.0);
            group.push((
                edge.id.as_str(),
                y,
                edge.source_offset,
            ));
        }
        if let Some(group) = target_groups.get_mut(edge.target.as_str()) {
            let y = rects
                .get(edge.source.as_str())
                .map(|r| r.center_y())
                .unwrap_or(0.0);
            group.push((
                edge.id.as_str(),
                y,
                edge.target_offset,
            ));
        }
    }

    let mut result = HashMap::new();
    for (is_source, groups) in [(true, source_groups), (false, target_groups)] {
        for (place_id, mut list) in groups {
            let Some(&rect) = rects.get(place_id) else {
                continue;
            };
            list.sort_by(|a, b| a.1.total_cmp(&b.1));
            let len = list.len().max(1) as f64;
            for (index, (edge_id, _, explicit)) in list.into_iter().enumerate() {
                let raw = explicit.unwrap_or((index as f64 + 0.5) / len);
                let clamped = clamp_cover_offset(rect.width, rect.height, raw);
                result.insert(
                    (edge_id.to_owned(), is_source),
                    clamped,
                );
            }
        }
    }

    result
}

/// Compute connector anchor sides and exact coordinates, matching the frontend edge router.
pub(crate) fn route_edge(
    source_rect: Rect,
    target_rect: Rect,
    source_item: &Item,
    target_item: &Item,
    edge: &Connection,
    cover_offsets: &HashMap<(String, bool), f64>,
) -> EdgeRoute {
    let source_is_cover = display_of(source_item) == Some("cover");
    let target_is_cover = display_of(target_item) == Some("cover");
    let fixed_source = source_is_cover || edge.source_offset.is_some();
    let fixed_target = target_is_cover || edge.target_offset.is_some();
    let fixed_ports = fixed_source || fixed_target;

    let (auto_source, auto_target) = if target_rect.x >= source_rect.right() - 8.0 {
        (Side::Right, Side::Left)
    } else if source_rect.x >= target_rect.right() - 8.0 {
        (Side::Left, Side::Right)
    } else if target_rect.y >= source_rect.bottom() - 8.0 {
        (Side::Bottom, Side::Top)
    } else if source_rect.y >= target_rect.bottom() - 8.0 {
        (Side::Top, Side::Bottom)
    } else {
        let dx = target_rect.center_x() - source_rect.center_x();
        let dy = target_rect.center_y() - source_rect.center_y();
        if dx.abs() >= dy.abs() {
            if dx >= 0.0 {
                (Side::Right, Side::Left)
            } else {
                (Side::Left, Side::Right)
            }
        } else if dy >= 0.0 {
            (Side::Bottom, Side::Top)
        } else {
            (Side::Top, Side::Bottom)
        }
    };

    let source_side = if fixed_source {
        Side::Right
    } else {
        auto_source
    };
    let target_side = if fixed_target {
        Side::Left
    } else {
        auto_target
    };

    let source_y_frac = cover_offsets
        .get(&(edge.id.clone(), true))
        .copied()
        .or(edge.source_offset)
        .unwrap_or(0.5);
    let target_y_frac = cover_offsets
        .get(&(edge.id.clone(), false))
        .copied()
        .or(edge.target_offset)
        .unwrap_or(0.5);

    let anchor = |rect: Rect, side: Side, frac: f64| match side {
        Side::Left => (
            rect.x,
            rect.y + rect.height * frac,
        ),
        Side::Right => (
            rect.right(),
            rect.y + rect.height * frac,
        ),
        Side::Top => (rect.center_x(), rect.y),
        Side::Bottom => (rect.center_x(), rect.bottom()),
    };

    let start = anchor(
        source_rect,
        source_side,
        source_y_frac,
    );
    let end = anchor(
        target_rect,
        target_side,
        target_y_frac,
    );

    let gap = match (source_side, target_side) {
        (Side::Right, Side::Left) => target_rect.x - source_rect.right(),
        (Side::Left, Side::Right) => source_rect.x - target_rect.right(),
        (Side::Bottom, Side::Top) => target_rect.y - source_rect.bottom(),
        (Side::Top, Side::Bottom) => source_rect.y - target_rect.bottom(),
        _ => ((end.0 - start.0).hypot(end.1 - start.1)).min(0.0),
    };

    let is_reverse_x = source_rect.x >= target_rect.right() - 8.0
        || (fixed_ports
            && target_rect.x < source_rect.right() - 8.0
            && target_rect.center_x() < source_rect.center_x());

    EdgeRoute {
        source_side,
        target_side,
        start,
        end,
        fixed_ports,
        is_reverse_x,
        gap,
    }
}

/// Control points for a cubic Bezier matching React Flow's `getBezierPath` curvature (0.25).
pub(crate) fn bezier_controls(route: EdgeRoute) -> ((f64, f64), (f64, f64)) {
    let (sx, sy) = route.start;
    let (tx, ty) = route.end;
    let dx = (tx - sx).abs();
    let dy = (ty - sy).abs();

    let offset = |dist: f64| {
        if dist >= 0.0 {
            0.5 * dist
        } else {
            0.25 * 25.0 * (-dist).sqrt()
        }
    };

    let ctrl = |x: f64, y: f64, side: Side, other_x: f64, other_y: f64| match side {
        Side::Left => (
            x - if x >= other_x {
                0.5 * (x - other_x)
            } else {
                offset(x - other_x).max(36.0)
            },
            y,
        ),
        Side::Right => (
            x + if other_x >= x {
                0.5 * (other_x - x)
            } else {
                offset(other_x - x).max(36.0)
            },
            y,
        ),
        Side::Top => (
            x,
            y - if y >= other_y {
                0.5 * (y - other_y)
            } else {
                offset(y - other_y).max(36.0)
            },
        ),
        Side::Bottom => (
            x,
            y + if other_y >= y {
                0.5 * (other_y - y)
            } else {
                offset(other_y - y).max(36.0)
            },
        ),
    };

    let _ = (dx, dy);
    (
        ctrl(
            sx,
            sy,
            route.source_side,
            tx,
            ty,
        ),
        ctrl(
            tx,
            ty,
            route.target_side,
            sx,
            sy,
        ),
    )
}

pub(crate) fn eval_bezier(
    p0: (f64, f64),
    p1: (f64, f64),
    p2: (f64, f64),
    p3: (f64, f64),
    t: f64,
) -> (f64, f64) {
    let u = 1.0 - t;
    let tt = t * t;
    let uu = u * u;
    let uuu = uu * u;
    let ttt = tt * t;
    let x = uuu * p0.0 + 3.0 * uu * t * p1.0 + 3.0 * u * tt * p2.0 + ttt * p3.0;
    let y = uuu * p0.1 + 3.0 * uu * t * p1.1 + 3.0 * u * tt * p2.1 + ttt * p3.1;
    (x, y)
}

fn card_label(item: &Item, place_id: &str) -> String {
    if !item.content.title.is_empty() {
        format!("\"{}\"", item.content.title)
    } else if !item.content.text.is_empty() {
        let preview: String = item.content.text.chars().take(28).collect();
        format!(
            "\"{}\"",
            preview.replace('\n', " ")
        )
    } else {
        format!(
            "{} ({})",
            item.kind,
            &place_id[..place_id.len().min(8)]
        )
    }
}

fn same_tab_visibility(a: &Placement, b: &Placement) -> bool {
    if !a.tab_id.is_empty() && !b.tab_id.is_empty() && a.group_id == b.group_id {
        return a.tab_id == b.tab_id;
    }
    true
}

pub(crate) fn analyze_board(board: &Board) -> BoardDiagnostics {
    let items: HashMap<&str, &Item> = board
        .items
        .iter()
        .map(|item| (item.id.as_str(), item))
        .collect();

    let mut estimated_heights = BTreeMap::new();
    let mut rects: HashMap<&str, Rect> = HashMap::new();

    for place in board.layout.placements.values() {
        let Some(&item) = items.get(place.item_id.as_str()) else {
            continue;
        };
        let rect = effective_rect(place, item);
        rects.insert(place.id.as_str(), rect);
        if is_auto_height_active(place, item) {
            estimated_heights.insert(place.id.clone(), rect.height);
        }
    }

    let mut warnings = Vec::new();
    let ordered_places: Vec<&Placement> = board.layout.placements.values().collect();

    // 1. Card-to-card overlaps (non-container, non-drawing, visible on same tab).
    for (i, a) in ordered_places.iter().enumerate() {
        let Some(&item_a) = items.get(a.item_id.as_str()) else {
            continue;
        };
        if is_container(&item_a.kind) || item_a.kind == "drawing" {
            continue;
        }
        let rect_a = rects[a.id.as_str()];

        for b in &ordered_places[i + 1..] {
            let Some(&item_b) = items.get(b.item_id.as_str()) else {
                continue;
            };
            if is_container(&item_b.kind) || item_b.kind == "drawing" {
                continue;
            }
            if !same_tab_visibility(a, b) {
                continue;
            }
            let rect_b = rects[b.id.as_str()];
            let (ox, oy) = rect_a.intersection_dims(rect_b);
            if ox > 2.0 && oy > 2.0 {
                let auto_note = if is_auto_height_active(a, item_a)
                    || is_auto_height_active(b, item_b)
                {
                    " (accounting for auto_height expansion)"
                } else {
                    ""
                };
                warnings.push(LayoutWarning {
                    code: "card_overlap",
                    severity: "warning",
                    message: format!(
                        "{} and {} overlap by {}x{}px{auto_note}. Separate them or increase vertical/horizontal spacing.",
                        card_label(item_a, &a.id),
                        card_label(item_b, &b.id),
                        ox.round() as i64,
                        oy.round() as i64,
                    ),
                    placements: vec![a.id.clone(), b.id.clone()],
                    connections: Vec::new(),
                });
            }
        }
    }

    // 2. Frame & column overflow (grouped children + visually inside cards sticking out).
    for container in &ordered_places {
        let Some(&container_item) = items.get(container.item_id.as_str()) else {
            continue;
        };
        if !matches!(
            container_item.kind.as_str(),
            "frame" | "column"
        ) {
            continue;
        }
        let frame_rect = rects[container.id.as_str()];
        let label_frame = card_label(container_item, &container.id);

        for child in &ordered_places {
            if child.id == container.id {
                continue;
            }
            let Some(&child_item) = items.get(child.item_id.as_str()) else {
                continue;
            };
            if is_container(&child_item.kind) || child_item.kind == "drawing" {
                continue;
            }
            if !child.tab_id.is_empty() {
                continue;
            }

            let child_rect = rects[child.id.as_str()];
            let grouped = child.group_id == container.id;

            // If not explicitly grouped, only check cards that clearly start inside this frame.
            if !grouped {
                if !child.group_id.is_empty() {
                    continue;
                }
                let (ox, oy) = frame_rect.intersection_dims(child_rect);
                let starts_inside_x = child_rect.x >= frame_rect.x - 4.0
                    && child_rect.x < frame_rect.right() - 16.0
                    && ox > child_rect.width * 0.4;
                let starts_inside_y = child_rect.y >= frame_rect.y - 4.0
                    && child_rect.y < frame_rect.bottom() - 16.0
                    && oy > 16.0;
                if !(starts_inside_x && starts_inside_y) {
                    continue;
                }
            }

            let mut issues = Vec::new();
            if child_rect.y < frame_rect.y + FRAME_HEADER_HEIGHT - 4.0 {
                issues.push(format!(
                    "overlaps top header (card y={} < frame content y={})",
                    child_rect.y.round() as i64,
                    (frame_rect.y + FRAME_HEADER_HEIGHT).round() as i64
                ));
            }
            if child_rect.x < frame_rect.x + 4.0 {
                issues.push("extends past left edge".into());
            }
            if child_rect.right() > frame_rect.right() - 4.0 {
                let needed_w = (child_rect.right() - frame_rect.x + 24.0).ceil() as i64;
                issues.push(format!(
                    "overflows right edge by {}px (increase frame width to >= {needed_w}px)",
                    (child_rect.right() - frame_rect.right()).ceil() as i64
                ));
            }
            if child_rect.bottom() > frame_rect.bottom() - 4.0 {
                let needed_h = (child_rect.bottom() - frame_rect.y + 24.0).ceil() as i64;
                let auto_hint = if is_auto_height_active(child, child_item) {
                    format!(
                        " (auto_height estimated ~{}px)",
                        child_rect.height.round() as i64
                    )
                } else {
                    String::new()
                };
                issues.push(format!(
                    "overflows bottom by {}px{auto_hint} (increase frame height to >= {needed_h}px)",
                    (child_rect.bottom() - frame_rect.bottom()).ceil() as i64
                ));
            }

            if !issues.is_empty() {
                let group_hint = if grouped {
                    ""
                } else {
                    " Consider also setting group_id to the frame placement ID."
                };
                warnings.push(LayoutWarning {
                    code: "frame_overflow",
                    severity: "warning",
                    message: format!(
                        "{} inside {} {}.{}",
                        card_label(child_item, &child.id),
                        label_frame,
                        issues.join("; "),
                        group_hint
                    ),
                    placements: vec![container.id.clone(), child.id.clone()],
                    connections: Vec::new(),
                });
            }
        }
    }

    // 3. Auto-height overflow inside tab_view + content clipping + oversized summary/compact.
    for place in &ordered_places {
        let Some(&item) = items.get(place.item_id.as_str()) else {
            continue;
        };

        if is_auto_height_active(place, item)
            && !place.tab_id.is_empty()
            && let Some(panel) = board.layout.placements.get(&place.group_id)
        {
            let est_h = estimated_item_height(place, item);
            let available = (panel.y + panel.height - place.y - 8.0).max(0.0);
            if est_h > available + 8.0 {
                let needed_h = (place.y + est_h - panel.y + 20.0).ceil() as i64;
                warnings.push(LayoutWarning {
                    code: "tab_view_overflow",
                    severity: "warning",
                    message: format!(
                        "{} inside tab \"{}\" has auto_height ~{}px which exceeds remaining tab_view height ({}px) and will clip/scroll. Increase tab_view height to >= {needed_h}px.",
                        card_label(item, &place.id),
                        place.tab_id,
                        est_h.round() as i64,
                        available.round() as i64,
                    ),
                    placements: vec![panel.id.clone(), place.id.clone()],
                    connections: Vec::new(),
                });
            }
        }

        if !is_auto_height_active(place, item)
            && matches!(
                item.kind.as_str(),
                "note"
                    | "record"
                    | "derivative"
                    | "checklist"
                    | "list"
                    | "columns"
                    | "text"
            )
        {
            let use_unclamped_floor = matches!(
                item.kind.as_str(),
                "note" | "record"
            ) && display_of(item).is_none();
            let needed = estimate_height(
                &item.kind,
                &item.content,
                item.master.is_some(),
                place.width,
                use_unclamped_floor,
            );
            if needed > place.height + 24.0 {
                let tip = if matches!(
                    item.kind.as_str(),
                    "note" | "record" | "derivative"
                ) {
                    format!(
                        "Set auto_height: true or increase height to >= {}px.",
                        needed.ceil() as i64
                    )
                } else {
                    format!(
                        "Increase height to >= {}px.",
                        needed.ceil() as i64
                    )
                };
                warnings.push(LayoutWarning {
                    code: "content_clipped",
                    severity: "warning",
                    message: format!(
                        "{} (height {}px) is likely too short for its content (estimated ~{}px). {tip}",
                        card_label(item, &place.id),
                        place.height.round() as i64,
                        needed.ceil() as i64,
                    ),
                    placements: vec![place.id.clone()],
                    connections: Vec::new(),
                });
            }
        }

        if !place.auto_height
            && matches!(
                display_of(item),
                Some("summary" | "compact")
            )
        {
            let ideal = estimate_height(
                &item.kind,
                &item.content,
                item.master.is_some(),
                place.width,
                false,
            );
            if place.height > ideal + 80.0 {
                warnings.push(LayoutWarning {
                    code: "oversized_card",
                    severity: "info",
                    message: format!(
                        "{} ({} layout, height {}px) has excessive vertical whitespace (content needs ~{}px). Reduce height to ~{}px.",
                        card_label(item, &place.id),
                        display_of(item).unwrap_or("compact"),
                        place.height.round() as i64,
                        ideal.ceil() as i64,
                        (ideal.ceil() as i64).max(132),
                    ),
                    placements: vec![place.id.clone()],
                    connections: Vec::new(),
                });
            }
        }
    }

    // 4. Connection diagnostics (backwards fixed ports, reverse flow, tight gaps, card crossings).
    let connections: Vec<&Connection> = board.layout.connections.values().collect();
    let cover_offsets = cover_port_offsets(
        &rects,
        &items,
        &board.layout.placements,
        &connections,
    );

    for edge in &connections {
        let (Some(src_place), Some(tgt_place)) = (
            board.layout.placements.get(&edge.source),
            board.layout.placements.get(&edge.target),
        ) else {
            continue;
        };
        let (Some(&src_item), Some(&tgt_item)) = (
            items.get(src_place.item_id.as_str()),
            items.get(tgt_place.item_id.as_str()),
        ) else {
            continue;
        };
        if !same_tab_visibility(src_place, tgt_place) {
            continue;
        }

        let src_rect = rects[src_place.id.as_str()];
        let tgt_rect = rects[tgt_place.id.as_str()];
        let route = route_edge(
            src_rect,
            tgt_rect,
            src_item,
            tgt_item,
            edge,
            &cover_offsets,
        );

        if route.is_reverse_x {
            if route.fixed_ports {
                warnings.push(LayoutWarning {
                    code: "backwards_edge",
                    severity: "warning",
                    message: format!(
                        "Connection {} -> {} goes right-to-left on fixed Right/Left ports (cover or explicit offset), so the arrow will loop behind cards. Place source left of target or remove explicit offsets.",
                        card_label(src_item, &src_place.id),
                        card_label(tgt_item, &tgt_place.id),
                    ),
                    placements: vec![src_place.id.clone(), tgt_place.id.clone()],
                    connections: vec![edge.id.clone()],
                });
            } else {
                warnings.push(LayoutWarning {
                    code: "reverse_edge",
                    severity: "info",
                    message: format!(
                        "Connection {} -> {} flows right-to-left (auto-routed Left -> Right). Place source left of target if a left-to-right reading order is intended.",
                        card_label(src_item, &src_place.id),
                        card_label(tgt_item, &tgt_place.id),
                    ),
                    placements: vec![src_place.id.clone(), tgt_place.id.clone()],
                    connections: vec![edge.id.clone()],
                });
            }
        }

        let min_gap = if edge.label.is_empty() { 40.0 } else { 80.0 };
        if route.gap > -4.0 && route.gap < min_gap {
            let label_note = if edge.label.is_empty() {
                ""
            } else {
                " and may clip its label"
            };
            warnings.push(LayoutWarning {
                code: "tight_edge_gap",
                severity: "warning",
                message: format!(
                    "Connection {} -> {} has only {}px between facing edges{label_note}. Leave at least {}px gap.",
                    card_label(src_item, &src_place.id),
                    card_label(tgt_item, &tgt_place.id),
                    route.gap.round().max(0.0) as i64,
                    min_gap as i64,
                ),
                placements: vec![src_place.id.clone(), tgt_place.id.clone()],
                connections: vec![edge.id.clone()],
            });
        }

        // Sample Bezier curve for crossings over unrelated non-container cards.
        let (c1, c2) = bezier_controls(route);
        for other in &ordered_places {
            if other.id == src_place.id || other.id == tgt_place.id {
                continue;
            }
            let Some(&other_item) = items.get(other.item_id.as_str()) else {
                continue;
            };
            if is_container(&other_item.kind) || other_item.kind == "drawing" {
                continue;
            }
            if !same_tab_visibility(src_place, other)
                || !same_tab_visibility(tgt_place, other)
            {
                continue;
            }
            let other_rect = rects[other.id.as_str()];
            let hits = (1..20).any(|step| {
                let t = step as f64 / 20.0;
                let (px, py) = eval_bezier(
                    route.start,
                    c1,
                    c2,
                    route.end,
                    t,
                );
                other_rect.contains_point(px, py)
            });
            if hits {
                warnings.push(LayoutWarning {
                    code: "edge_crosses_card",
                    severity: "warning",
                    message: format!(
                        "Connection {} -> {} passes through {}. Reposition cards to keep arrows clear.",
                        card_label(src_item, &src_place.id),
                        card_label(tgt_item, &tgt_place.id),
                        card_label(other_item, &other.id),
                    ),
                    placements: vec![other.id.clone()],
                    connections: vec![edge.id.clone()],
                });
                break;
            }
        }
    }

    // Sort warnings before info, then truncate to avoid bloating MCP responses.
    warnings.sort_by_key(|warning| if warning.severity == "warning" { 0 } else { 1 });
    warnings.truncate(MAX_WARNINGS);

    BoardDiagnostics { estimated_heights, warnings }
}

pub(crate) fn tab_view_header_height() -> f64 {
    TAB_VIEW_HEADER_HEIGHT
}

#[cfg(test)]
mod tests {
    use super::*;
    use mind_domain::{CardField, Layout};

    fn make_item(id: &str, kind: &str, content: Content) -> Item {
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

    fn make_place(
        id: &str,
        item_id: &str,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> Placement {
        Placement {
            id: id.into(),
            item_id: item_id.into(),
            x,
            y,
            width,
            height,
            auto_height: false,
            group_id: String::new(),
            tabs: Vec::new(),
            tab_id: String::new(),
            layer: 0,
        }
    }

    fn make_board(
        items: Vec<Item>,
        placements: Vec<Placement>,
        connections: Vec<Connection>,
    ) -> Board {
        let mut layout = Layout::default();
        for p in placements {
            layout.placements.insert(p.id.clone(), p);
        }
        for c in connections {
            layout.connections.insert(c.id.clone(), c);
        }
        Board {
            board: make_item(
                "b",
                "board",
                Content {
                    title: "Board".into(),
                    ..Default::default()
                },
            ),
            items,
            ancestors: Vec::new(),
            layout,
            can_edit: true,
        }
    }

    #[test]
    fn auto_height_estimation_grows_with_long_text_and_detects_frame_overflow() {
        let frame = make_item(
            "f-item",
            "frame",
            Content {
                title: "Section".into(),
                ..Default::default()
            },
        );
        let tall_note = make_item(
            "n-item",
            "note",
            Content {
                title: "Detailed notes".into(),
                text: "This is a long paragraph that will wrap across many lines when placed inside a narrow card on the canvas. ".repeat(6),
                ..Default::default()
            },
        );

        let mut p_frame = make_place(
            "p-frame", "f-item", 0.0, 0.0, 400.0, 260.0,
        );
        p_frame.layer = -1;
        let mut p_note = make_place(
            "p-note", "n-item", 20.0, 60.0, 280.0, 140.0,
        );
        p_note.auto_height = true;
        p_note.group_id = "p-frame".into();

        let board = make_board(
            vec![frame, tall_note],
            vec![p_frame, p_note],
            Vec::new(),
        );
        let diag = analyze_board(&board);

        assert!(diag.estimated_heights["p-note"] > 260.0);
        assert!(
            diag.warnings
                .iter()
                .any(|w| w.code == "frame_overflow")
        );
    }

    #[test]
    fn detects_overlap_and_ignores_different_tabs() {
        let a = make_item(
            "a",
            "note",
            Content {
                title: "A".into(),
                ..Default::default()
            },
        );
        let b = make_item(
            "b",
            "note",
            Content {
                title: "B".into(),
                ..Default::default()
            },
        );

        let board = make_board(
            vec![a.clone(), b.clone()],
            vec![
                make_place(
                    "pa", "a", 0.0, 0.0, 240.0, 180.0,
                ),
                make_place(
                    "pb", "b", 120.0, 40.0, 240.0, 180.0,
                ),
            ],
            Vec::new(),
        );
        assert!(
            analyze_board(&board)
                .warnings
                .iter()
                .any(|w| w.code == "card_overlap")
        );

        let mut pa = make_place(
            "pa", "a", 20.0, 80.0, 240.0, 180.0,
        );
        pa.group_id = "panel".into();
        pa.tab_id = "before".into();
        let mut pb = make_place(
            "pb", "b", 20.0, 80.0, 240.0, 180.0,
        );
        pb.group_id = "panel".into();
        pb.tab_id = "after".into();
        let board_tabs = make_board(
            vec![a, b],
            vec![pa, pb],
            Vec::new(),
        );
        assert!(
            !analyze_board(&board_tabs)
                .warnings
                .iter()
                .any(|w| w.code == "card_overlap")
        );
    }

    #[test]
    fn routes_edges_cleanly_in_all_four_directions() {
        let item = make_item(
            "i",
            "record",
            Content {
                title: "Card".into(),
                ..Default::default()
            },
        );
        let edge = Connection {
            id: "e1".into(),
            source: "s".into(),
            target: "t".into(),
            label: String::new(),
            semantic: true,
            source_offset: None,
            target_offset: None,
        };
        let offsets = HashMap::new();

        // Left -> Right
        let lr = route_edge(
            Rect {
                x: 0.0,
                y: 0.0,
                width: 200.0,
                height: 100.0,
            },
            Rect {
                x: 320.0,
                y: 0.0,
                width: 200.0,
                height: 100.0,
            },
            &item,
            &item,
            &edge,
            &offsets,
        );
        assert_eq!(
            (lr.source_side, lr.target_side),
            (Side::Right, Side::Left)
        );
        assert!(!lr.is_reverse_x);

        // Right -> Left
        let rl = route_edge(
            Rect {
                x: 320.0,
                y: 0.0,
                width: 200.0,
                height: 100.0,
            },
            Rect {
                x: 0.0,
                y: 0.0,
                width: 200.0,
                height: 100.0,
            },
            &item,
            &item,
            &edge,
            &offsets,
        );
        assert_eq!(
            (rl.source_side, rl.target_side),
            (Side::Left, Side::Right)
        );
        assert!(rl.is_reverse_x);

        // Top -> Bottom
        let tb = route_edge(
            Rect {
                x: 0.0,
                y: 0.0,
                width: 200.0,
                height: 100.0,
            },
            Rect {
                x: 10.0,
                y: 200.0,
                width: 200.0,
                height: 100.0,
            },
            &item,
            &item,
            &edge,
            &offsets,
        );
        assert_eq!(
            (tb.source_side, tb.target_side),
            (Side::Bottom, Side::Top)
        );
    }

    #[test]
    fn detects_oversized_summary_and_backwards_cover_edge() {
        let mut props = HashMap::new();
        props.insert(
            "display".into(),
            "summary".into(),
        );
        props.insert(
            "summary".into(),
            "Short summary.".into(),
        );
        let summary = make_item(
            "s",
            "document",
            Content {
                title: "Findings".into(),
                properties: props,
                ..Default::default()
            },
        );
        let mut cover_props = HashMap::new();
        cover_props.insert(
            "display".into(),
            "cover".into(),
        );
        let cover = make_item(
            "c",
            "image",
            Content {
                title: "Cover".into(),
                properties: cover_props,
                fields: vec![CardField {
                    name: "Kind".into(),
                    value: "UI".into(),
                    ..Default::default()
                }],
                ..Default::default()
            },
        );
        let board = make_board(
            vec![summary, cover],
            vec![
                make_place(
                    "ps", "s", 0.0, 0.0, 480.0, 320.0,
                ),
                make_place(
                    "pc", "c", 600.0, 0.0, 260.0, 420.0,
                ),
            ],
            vec![Connection {
                id: "e1".into(),
                source: "pc".into(),
                target: "ps".into(),
                label: "Backwards".into(),
                semantic: true,
                source_offset: None,
                target_offset: None,
            }],
        );
        let diag = analyze_board(&board);
        assert!(
            diag.warnings
                .iter()
                .any(|w| w.code == "oversized_card")
        );
        assert!(
            diag.warnings
                .iter()
                .any(|w| w.code == "backwards_edge" && w.severity == "warning")
        );
    }
}
