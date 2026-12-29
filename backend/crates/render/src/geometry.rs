use std::collections::{BTreeMap, HashMap};

use mind_domain::{CardField, Connection, Content, Item, Placement};

pub(crate) const FRAME_HEADER_HEIGHT: f64 = 44.0;
pub(crate) const TAB_VIEW_HEADER_HEIGHT: f64 = 48.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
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
pub enum Side {
    Left,
    Right,
    Top,
    Bottom,
}

#[derive(Debug, Clone, Copy)]
pub struct EdgeRoute {
    pub source_side: Side,
    pub target_side: Side,
    pub start: (f64, f64),
    pub end: (f64, f64),
    pub fixed_ports: bool,
    pub is_reverse_x: bool,
    pub gap: f64,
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
    if has_master
        || (structured
            && matches!(
                kind,
                "note" | "record" | "document"
            ))
    {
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

pub(crate) fn is_web_url(value: &str) -> bool {
    let url = value.trim();
    url.starts_with("http://") || url.starts_with("https://")
}

pub(crate) fn has_primary_source(content: &Content) -> bool {
    is_web_url(&content.url)
}

pub(crate) fn is_pure_link_field(field: &CardField) -> bool {
    field.kind == "link" && field.source_url.is_empty() && is_web_url(&field.value)
}

pub(crate) fn split_trailing_links<'s, 'a>(
    fields: &'s [&'a CardField],
) -> (
    &'s [&'a CardField],
    &'s [&'a CardField],
) {
    let mut split = fields.len();
    while split > 0 && is_pure_link_field(fields[split - 1]) {
        split -= 1;
    }
    fields.split_at(split)
}

pub(crate) fn citation_label(field: &CardField) -> Option<String> {
    if !is_web_url(&field.source_url) {
        return None;
    }
    if !field.source_label.is_empty() {
        return Some(field.source_label.clone());
    }
    url::Url::parse(field.source_url.trim())
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .or_else(|| Some(field.source_url.clone()))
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
