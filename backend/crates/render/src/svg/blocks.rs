use std::fmt::Write as _;

use mind_domain::{BlockRow, CardField, Item};

use super::{MAX_LINES_PER_CARD, SvgWriter};
use crate::{
    geometry::{
        Rect, citation_label, is_pure_link_field, split_trailing_links, visible_fields,
    },
    text::{measure_text_px, truncate_line, wrap_text},
    theme::{field_tone_color, item_title, primary_source_label},
};

impl SvgWriter {
    #[allow(clippy::too_many_arguments)]
    fn draw_source_chip(
        &mut self,
        x: f64,
        y: f64,
        max_w: f64,
        label: &str,
        fg: &'static str,
        text_op: f64,
        align_right: bool,
    ) -> f64 {
        let arrow_w = 13.0;
        let pad_x = 14.0;
        let lbl = truncate_line(
            label,
            (max_w - pad_x - arrow_w).max(18.0),
            11.5,
        );
        let chip_w = (measure_text_px(&lbl, 11.5) + pad_x + arrow_w).min(max_w);
        let rx = if align_right { x - chip_w } else { x };
        let _ = writeln!(
            self.buf,
            r#"<rect x="{rx:.1}" y="{y:.1}" width="{chip_w:.1}" height="21" rx="6" fill="{fg}" fill-opacity="0.06" stroke="{fg}" stroke-opacity="0.13" stroke-width="1"/>"#
        );
        self.draw_text(
            rx + 7.0,
            y + 14.0,
            &lbl,
            11.5,
            fg,
            "500",
            text_op,
            false,
            "start",
        );
        self.draw_text(
            rx + chip_w - 7.0,
            y + 14.0,
            "↗",
            11.0,
            fg,
            "500",
            text_op * 0.72,
            false,
            "end",
        );
        chip_w
    }

    fn draw_chip_flow(
        &mut self,
        x: f64,
        y: f64,
        max_w: f64,
        labels: &[String],
        fg: &'static str,
        text_op: f64,
    ) -> f64 {
        let mut cx = x;
        let mut cy = y;
        let limit = x + max_w;
        for label in labels {
            let needed = (measure_text_px(label, 11.5) + 27.0).min(max_w);
            if cx > x && cx + needed > limit {
                cx = x;
                cy += 27.0;
            }
            let drawn = self.draw_source_chip(
                cx,
                cy,
                (limit - cx).max(40.0),
                label,
                fg,
                text_op,
                false,
            );
            cx += drawn + 6.0;
        }
        (cy - y) + 21.0
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn draw_composed_body(
        &mut self,
        rect: Rect,
        item: &Item,
        fg: &'static str,
        _subtle: &'static str,
        _subtle_op: f64,
        colored_card: bool,
        auto_h: bool,
    ) {
        let p = self.palette;
        let inner_x = rect.x + 16.0;
        let inner_w = (rect.width - 32.0).max(48.0);
        let mut cy = rect.y + 15.0;
        let chip_op = if colored_card { 0.88 } else { 0.82 };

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
            cy += 10.0;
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
                    0.86,
                    false,
                    "start",
                );
                cy += 19.5;
            }
            cy += 10.0;
        }

        let visible = visible_fields(&item.content);
        let (body_fields, footer_links) = split_trailing_links(&visible);
        let mut has_body = !item.content.title.is_empty() || !item.content.text.is_empty();

        if !body_fields.is_empty() {
            has_body = true;
            let label_w = (inner_w * 0.32).clamp(48.0, 112.0);
            let val_x = inner_x + label_w + 10.0;
            let val_w = (inner_w - label_w - 10.0).max(48.0);
            let mut row_count = 0usize;
            let mut idx = 0usize;

            while idx < body_fields.len() {
                if !auto_h && cy + 18.0 > rect.bottom() - 8.0 {
                    break;
                }
                if row_count > 0 {
                    let div_y = cy + 4.0;
                    let _ = writeln!(
                        self.buf,
                        r#"<line x1="{inner_x:.1}" y1="{div_y:.1}" x2="{:.1}" y2="{div_y:.1}" stroke="{fg}" stroke-opacity="0.08" stroke-width="1"/>"#,
                        inner_x + inner_w,
                    );
                    cy += 12.0;
                }
                row_count += 1;

                if is_pure_link_field(body_fields[idx]) {
                    let mut labels = Vec::new();
                    while idx < body_fields.len() && is_pure_link_field(body_fields[idx]) {
                        let f = body_fields[idx];
                        labels.push(if f.short_value.is_empty() {
                            f.name.clone()
                        } else {
                            f.short_value.clone()
                        });
                        idx += 1;
                    }
                    let used = self.draw_chip_flow(
                        inner_x, cy, inner_w, &labels, fg, chip_op,
                    );
                    cy += used + 4.0;
                    continue;
                }

                let field = body_fields[idx];
                idx += 1;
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
                let cite = citation_label(field);

                if matches!(
                    field.kind.as_str(),
                    "status" | "solid" | "dashed" | "link"
                ) {
                    let mut value_max_w = inner_w;
                    let mut cite_next_line = false;
                    if let Some(ref c_lbl) = cite {
                        let chip_w =
                            (measure_text_px(c_lbl, 11.5) + 27.0).min(inner_w * 0.55);
                        if measure_text_px(shown, 13.0) + 20.0 + chip_w <= inner_w {
                            value_max_w = (inner_w - chip_w - 10.0).max(48.0);
                            self.draw_source_chip(
                                inner_x + inner_w,
                                cy,
                                chip_w,
                                c_lbl,
                                fg,
                                chip_op,
                                true,
                            );
                        } else {
                            cite_next_line = true;
                        }
                    }
                    let val_lines_count = self.draw_field_value(
                        inner_x,
                        cy,
                        value_max_w,
                        field,
                        shown,
                        tone,
                        auto_h,
                    );
                    let row_h = (val_lines_count as f64 * 19.0).max(22.0);
                    cy += row_h;
                    if cite_next_line && let Some(ref c_lbl) = cite {
                        cy += 4.0;
                        self.draw_source_chip(
                            inner_x + inner_w,
                            cy,
                            inner_w,
                            c_lbl,
                            fg,
                            chip_op,
                            true,
                        );
                        cy += 22.0;
                    }
                    cy += 4.0;
                    continue;
                }

                if let Some(ref c_lbl) = cite {
                    let chip_w = (measure_text_px(c_lbl, 11.5) + 27.0).min(inner_w * 0.62);
                    let hdr_label_w = (inner_w - chip_w - 10.0).max(48.0);
                    let lbl = truncate_line(&field.name, hdr_label_w, 12.0);
                    self.draw_text(
                        inner_x,
                        cy + 14.0,
                        &lbl,
                        12.0,
                        fg,
                        "400",
                        0.7,
                        false,
                        "start",
                    );
                    self.draw_source_chip(
                        inner_x + inner_w,
                        cy,
                        chip_w,
                        c_lbl,
                        fg,
                        chip_op,
                        true,
                    );
                    cy += 25.0;
                    let val_lines_count = self.draw_field_value(
                        inner_x, cy, inner_w, field, shown, tone, auto_h,
                    );
                    let row_h = (val_lines_count as f64 * 19.0).max(22.0);
                    cy += row_h + 4.0;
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
                        0.7,
                        false,
                        "start",
                    );
                }

                let val_lines_count = self.draw_field_value(
                    val_x, cy, val_w, field, shown, tone, auto_h,
                );
                let row_h =
                    (label_lines.len().max(val_lines_count) as f64 * 19.0).max(22.0);
                cy += row_h + 4.0;
            }
            cy += 6.0;
        }

        let mut footer_chips: Vec<String> = footer_links
            .iter()
            .map(|f| {
                if f.short_value.is_empty() {
                    f.name.clone()
                } else {
                    f.short_value.clone()
                }
            })
            .collect();
        if let Some(src) = primary_source_label(&item.content) {
            footer_chips.push(src);
        }

        if !footer_chips.is_empty() || item.master.is_some() {
            let footer_h = if !footer_chips.is_empty() { 24.0 } else { 18.0 };
            let mut fy = if auto_h {
                cy
            } else {
                (rect.bottom() - 15.0 - footer_h).max(cy)
            };
            if fy <= rect.bottom() - 12.0 {
                if has_body {
                    let _ = writeln!(
                        self.buf,
                        r#"<line x1="{inner_x:.1}" y1="{fy:.1}" x2="{:.1}" y2="{fy:.1}" stroke="{fg}" stroke-opacity="0.10" stroke-width="1"/>"#,
                        inner_x + inner_w,
                    );
                    fy += 9.0;
                }
                if !footer_chips.is_empty() {
                    let used = self.draw_chip_flow(
                        inner_x,
                        fy,
                        inner_w,
                        &footer_chips,
                        fg,
                        chip_op,
                    );
                    if let Some(master) = &item.master {
                        let lbl = format!(
                            "Original · v{}",
                            master.version
                        );
                        self.draw_text(
                            inner_x + inner_w,
                            fy + used - 6.0,
                            &lbl,
                            12.0,
                            fg,
                            "500",
                            0.74,
                            false,
                            "end",
                        );
                    }
                } else if let Some(master) = &item.master {
                    let lbl = format!(
                        "Original · v{}",
                        master.version
                    );
                    self.draw_text(
                        inner_x,
                        fy + 14.0,
                        &lbl,
                        12.0,
                        fg,
                        "500",
                        0.74,
                        false,
                        "start",
                    );
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn draw_compact_or_summary_body(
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
        let compact_links: Vec<&CardField> = visible
            .iter()
            .copied()
            .filter(|f| f.kind == "link")
            .collect();
        let details: Vec<&CardField> = visible
            .iter()
            .copied()
            .filter(|f| f.kind != "status" && f.kind != "link")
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

        let mut footer_chips: Vec<String> = compact_links
            .iter()
            .map(|f| {
                if f.short_value.is_empty() {
                    f.name.clone()
                } else {
                    f.short_value.clone()
                }
            })
            .collect();
        if let Some(src) = primary_source_label(&item.content) {
            footer_chips.push(src);
        }

        if !status.is_empty() || !footer_chips.is_empty() {
            let footer_y = (rect.bottom() - 34.0).max(cy);
            let chip_op = if colored_card { 0.88 } else { 0.82 };
            if !status.is_empty() {
                self.draw_inline_fields(
                    inner_x,
                    footer_y,
                    inner_w * 0.55,
                    &status,
                    fg,
                    colored_card,
                );
            }
            let mut rx = rect.right() - 17.0;
            for lbl in footer_chips.iter().rev() {
                let avail = (rx - inner_x).max(0.0);
                if avail < 36.0 {
                    break;
                }
                let drawn = self.draw_source_chip(
                    rx,
                    footer_y,
                    avail.min(inner_w * 0.6),
                    lbl,
                    fg,
                    chip_op,
                    true,
                );
                rx -= drawn + 6.0;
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
                    let lbl = truncate_line(
                        shown,
                        (remaining - 12.0).max(16.0),
                        12.0,
                    );
                    let bw = (measure_text_px(&lbl, 12.0) + 12.0).min(remaining);
                    let _ = writeln!(
                        self.buf,
                        r#"<rect x="{cx:.1}" y="{y:.1}" width="{bw:.1}" height="20" rx="5" fill="{tone}" fill-opacity="0.06"/>"#
                    );
                    self.draw_text(
                        cx + 6.0,
                        y + 14.0,
                        &lbl,
                        12.0,
                        tone,
                        "500",
                        1.0,
                        true,
                        "start",
                    );
                    cx += bw + 8.0;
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
                    wrap_text(
                        shown,
                        (max_w - 12.0).max(24.0),
                        12.0,
                        Some(8),
                    )
                } else {
                    vec![truncate_line(
                        shown,
                        (max_w - 12.0).max(24.0),
                        12.0,
                    )]
                };
                let max_line_w = lines
                    .iter()
                    .map(|l| measure_text_px(l, 12.0))
                    .fold(0.0_f64, f64::max);
                let box_w = (max_line_w + 12.0).min(max_w);
                let box_h = (lines.len().max(1) as f64 * 18.0) + 4.0;
                let _ = writeln!(
                    self.buf,
                    r#"<rect x="{x:.1}" y="{:.1}" width="{box_w:.1}" height="{box_h:.1}" rx="5" fill="{tone}" fill-opacity="0.06"/>"#,
                    y + 1.0,
                );
                for (idx, l) in lines.iter().enumerate() {
                    self.draw_text(
                        x + 6.0,
                        y + 15.0 + idx as f64 * 18.0,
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
            "link" => {
                let label = if field.short_value.is_empty() {
                    &field.name
                } else {
                    &field.short_value
                };
                self.draw_source_chip(
                    x, y, max_w, label, tone, 0.85, false,
                );
                1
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

    pub(super) fn draw_list_or_columns(&mut self, rect: Rect, item: &Item) {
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

        let columns: Vec<(String, &[BlockRow])> = if is_columns {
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
}
