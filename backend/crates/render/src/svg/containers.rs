use std::fmt::Write as _;

use mind_domain::{Item, Placement};

use super::{MAX_LINES_PER_CARD, SvgWriter};
use crate::{
    geometry::{Rect, TAB_VIEW_HEADER_HEIGHT},
    text::{measure_text_px, truncate_line, wrap_text},
    theme::{parse_view_box, valid_svg_path},
};

impl SvgWriter {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn draw_frameless_or_container(
        &mut self,
        rect: Rect,
        place: &Placement,
        item: &Item,
        display: Option<&str>,
        heading: &str,
        bg: &'static str,
        fg: &'static str,
        color_name: &'static str,
        image_key: Option<&str>,
        active_tab: Option<&str>,
    ) -> bool {
        let p = self.palette;
        match (item.kind.as_str(), display) {
            ("collection", _) if !place.collection_layout.is_empty() => {
                let name = place
                    .collection_view
                    .as_ref()
                    .map_or(heading, |view| {
                        view.name.as_str()
                    });

                self.draw_text(
                    rect.x + 12.0,
                    rect.y + 17.0,
                    &truncate_line(name, rect.width - 24.0, 14.0),
                    14.0,
                    fg,
                    "600",
                    0.75,
                    false,
                    "start",
                );

                true
            }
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
                    heading,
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
                true
            }
            ("tab_view", _) => {
                self.draw_tab_view(rect, place, active_tab);
                true
            }
            ("text", _) => {
                let source = if item.content.text.is_empty() {
                    heading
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
                true
            }
            ("shape", _) => {
                self.draw_shape(rect, item, bg, fg);
                true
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
                true
            }
            ("image", Some("cover")) => {
                self.draw_cover_card(rect, item, heading, image_key);
                true
            }
            _ => false,
        }
    }

    fn draw_tab_view(&mut self, rect: Rect, place: &Placement, active_tab: Option<&str>) {
        let p = self.palette;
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
        let hdr_h = TAB_VIEW_HEADER_HEIGHT;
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
    }

    fn draw_shape(&mut self, rect: Rect, item: &Item, bg: &'static str, fg: &'static str) {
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
    }

    fn draw_cover_card(
        &mut self,
        rect: Rect,
        item: &Item,
        heading: &str,
        image_key: Option<&str>,
    ) {
        let p = self.palette;
        let header = 32.0_f64.min(rect.height * 0.4);
        let radius = 28.0_f64
            .min(rect.width / 2.0)
            .min((rect.height - header) / 2.0)
            .max(6.0);
        let label = truncate_line(
            heading,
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
            image_key,
            "xMidYMin slice",
        );
        let _ = writeln!(self.buf, "</g>");
        self.draw_card_badges(rect, item);
    }
}
