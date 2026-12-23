use mind_domain::{Content, Item, Placement};

use crate::{
    geometry::{Rect, display_of_parts, has_primary_source, visible_fields},
    text::wrap_text,
};

pub fn default_width(kind: &str, content: &Content) -> f64 {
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

pub fn estimate_height(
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
        ("record" | "note" | "derivative", Some("composed")) => estimate_composed_height(
            content,
            has_master,
            width,
            auto_height,
        ),
        ("record" | "note" | "derivative" | "document", Some("compact" | "summary")) => {
            estimate_compact_or_summary_height(
                kind,
                content,
                display,
                has_master,
                width,
                auto_height,
            )
        }
        ("note" | "record", None) => estimate_plain_card_height(
            kind,
            content,
            width,
            auto_height,
        ),
        ("derivative", _) => 196.0,
        ("checklist", _) => {
            let count = content
                .text
                .lines()
                .filter(|line| !line.is_empty())
                .count();
            (36.0 + 22.0 + count as f64 * 34.0).max(120.0)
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

fn estimate_composed_height(
    content: &Content,
    has_master: bool,
    width: f64,
    auto_height: bool,
) -> f64 {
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
                (label_lines.max(val_lines) as f64 * 19.0).max(23.0)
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

fn estimate_compact_or_summary_height(
    kind: &str,
    content: &Content,
    display: Option<&str>,
    has_master: bool,
    width: f64,
    auto_height: bool,
) -> f64 {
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

fn estimate_plain_card_height(
    kind: &str,
    content: &Content,
    width: f64,
    auto_height: bool,
) -> f64 {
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

pub fn dimensions(kind: &str, content: &Content) -> (f64, f64) {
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

pub fn estimated_item_height(place: &Placement, item: &Item) -> f64 {
    estimate_height(
        &item.kind,
        &item.content,
        item.master.is_some(),
        place.width,
        is_auto_height_active(place, item),
    )
    .ceil()
}

pub fn effective_rect(place: &Placement, item: &Item) -> Rect {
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
