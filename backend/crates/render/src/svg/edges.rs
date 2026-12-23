use std::{collections::HashMap, fmt::Write as _};

use mind_domain::Connection;

use super::SvgWriter;
use crate::{
    diagnostics::BoardDiagnostics,
    geometry::{EdgeRoute, Rect, Side, bezier_controls, eval_bezier},
    text::{measure_text_px, truncate_line},
};

impl SvgWriter {
    pub(crate) fn draw_edge(&mut self, edge: &Connection, route: EdgeRoute) {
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

    pub(crate) fn draw_edge_label(&mut self, edge: &Connection, route: EdgeRoute) {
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

    pub(crate) fn draw_diagnostics(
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
}
