mod blocks;
mod cards;
mod containers;
mod edges;

use std::fmt::Write as _;

use mind_domain::Item;

use crate::{
    geometry::Rect,
    text::measure_text_px,
    theme::{Palette, escape_xml},
};

pub(super) const MAX_LINES_PER_CARD: usize = 40;

pub(crate) struct SvgWriter {
    pub(super) buf: String,
    pub(super) defs: String,
    clip_seq: usize,
    pub(super) palette: Palette,
}

impl SvgWriter {
    pub(crate) fn new(palette: Palette) -> Self {
        Self {
            buf: String::with_capacity(16 * 1024),
            defs: String::with_capacity(2048),
            clip_seq: 0,
            palette,
        }
    }

    pub(super) fn next_clip(&mut self, x: f64, y: f64, w: f64, h: f64, r: f64) -> String {
        self.clip_seq += 1;
        let id = format!("c{}", self.clip_seq);
        let _ = writeln!(
            self.defs,
            r#"<clipPath id="{id}"><rect x="{x:.1}" y="{y:.1}" width="{w:.1}" height="{h:.1}" rx="{r:.1}" ry="{r:.1}"/></clipPath>"#
        );
        id
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw_text(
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
    pub(super) fn draw_card_shell(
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

    pub(super) fn draw_embedded_image(
        &mut self,
        rect: Rect,
        image_key: Option<&str>,
        aspect: &str,
    ) {
        if let Some(key) = image_key {
            let _ = writeln!(
                self.buf,
                r#"<image x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" preserveAspectRatio="{aspect}" href="asset:{}"/>"#,
                rect.x,
                rect.y,
                rect.width,
                rect.height,
                escape_xml(key),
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

    pub(super) fn draw_card_badges(&mut self, rect: Rect, item: &Item) {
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

    pub(crate) fn finish(
        self,
        viewport: Rect,
        pixel_w: u32,
        pixel_h: u32,
        scale: f64,
    ) -> String {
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
