use std::fmt::Write as _;

use mind_domain::{BlockRow, CardField, Item};

use super::{MAX_LINES_PER_CARD, SvgWriter};
use crate::{
    geometry::{Rect, visible_fields},
    text::{measure_text_px, truncate_line, wrap_text},
    theme::{field_tone_color, item_title, primary_source_label},
};

impl SvgWriter {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn draw_composed_body(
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
