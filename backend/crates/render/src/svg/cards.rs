use std::fmt::Write as _;

use mind_domain::{CollectionPreview, Item, Placement};

use super::{MAX_LINES_PER_CARD, SvgWriter};
use crate::{
    geometry::{Rect, display_of},
    sizing::is_auto_height_active,
    text::{measure_text_px, truncate_line, wrap_text},
    theme::{card_colors, item_title, primary_source_label},
};

impl SvgWriter {
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw_card(
        &mut self,
        rect: Rect,
        place: &Placement,
        item: &Item,
        preview: Option<&CollectionPreview>,
        image_key: Option<&str>,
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

        if self.draw_frameless_or_container(
            rect, place, item, display, &heading, bg, fg, color_name, image_key, active_tab,
        ) {
            return;
        }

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
                self.draw_destination_card(rect, item, &heading, fg);
            }
            ("image", Some("preview")) => {
                self.draw_image_preview_card(
                    rect, item, &heading, image_key,
                );
            }
            ("image", _) => {
                self.draw_image_card(rect, item, image_key);
            }
            ("tabs", _) => {
                self.draw_tabs_bar(rect, item);
            }
            ("list" | "columns", _) => {
                self.draw_list_or_columns(rect, item);
            }
            ("board", _) => {
                self.draw_board_card(rect, &heading, fg);
            }
            ("bookmark", _) => {
                self.draw_bookmark_card(rect, item, &heading, fg);
            }
            ("collection", _) => {
                self.draw_collection_card(rect, &heading, fg, preview);
            }
            ("checklist", _) => {
                self.draw_checklist_card(rect, item, &heading, fg);
            }
            ("document", _) => {
                self.draw_document_card(rect, item, &heading, fg);
            }
            _ => {
                self.draw_plain_card(
                    rect, item, &heading, fg, auto_h,
                );
            }
        }

        let _ = writeln!(self.buf, "</g>");
        self.draw_card_badges(rect, item);
    }

    fn draw_destination_card(
        &mut self,
        rect: Rect,
        item: &Item,
        heading: &str,
        fg: &'static str,
    ) {
        let p = self.palette;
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
            heading,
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

    fn draw_image_preview_card(
        &mut self,
        rect: Rect,
        item: &Item,
        heading: &str,
        image_key: Option<&str>,
    ) {
        let p = self.palette;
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
        self.draw_embedded_image(
            thumb,
            image_key,
            "xMidYMid slice",
        );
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
        for line in wrap_text(heading, text_w, 16.0, Some(2)) {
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

    fn draw_image_card(&mut self, rect: Rect, item: &Item, image_key: Option<&str>) {
        let p = self.palette;
        self.draw_embedded_image(
            rect,
            image_key,
            "xMidYMid meet",
        );
        if !item.content.title.is_empty() {
            let lbl = truncate_line(
                &item.content.title,
                (rect.width - 28.0).max(32.0),
                12.0,
            );
            let pill_w = (measure_text_px(&lbl, 12.0) + 16.0).min(rect.width - 16.0);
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

    fn draw_tabs_bar(&mut self, rect: Rect, item: &Item) {
        let p = self.palette;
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

    fn draw_board_card(&mut self, rect: Rect, heading: &str, fg: &'static str) {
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
            heading,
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

    fn draw_bookmark_card(
        &mut self,
        rect: Rect,
        item: &Item,
        heading: &str,
        fg: &'static str,
    ) {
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
        let lbl = truncate_line(heading, tw, 15.0);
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

    fn draw_collection_card(
        &mut self,
        rect: Rect,
        heading: &str,
        fg: &'static str,
        preview: Option<&CollectionPreview>,
    ) {
        let p = self.palette;
        let count = preview.map(|pr| pr.count).unwrap_or(0);
        let title_w = (rect.width - 70.0).max(40.0);
        let lbl = truncate_line(heading, title_w, 16.0);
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

    fn draw_checklist_card(
        &mut self,
        rect: Rect,
        item: &Item,
        heading: &str,
        fg: &'static str,
    ) {
        let inner_w = (rect.width - 36.0).max(40.0);
        let lbl = truncate_line(heading, inner_w, 17.0);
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

    fn draw_document_card(
        &mut self,
        rect: Rect,
        item: &Item,
        heading: &str,
        fg: &'static str,
    ) {
        let p = self.palette;
        let inner_w = (rect.width - 36.0).max(40.0);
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
        let lbl = truncate_line(heading, inner_w, 17.0);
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

    fn draw_plain_card(
        &mut self,
        rect: Rect,
        item: &Item,
        heading: &str,
        fg: &'static str,
        auto_h: bool,
    ) {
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
                heading, inner_w, title_size, max_t,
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
