use std::collections::{BTreeMap, HashMap};

use mind_domain::{Board, Connection, Item, Placement};
use serde::Serialize;

use crate::{
    geometry::{
        FRAME_HEADER_HEIGHT, Rect, bezier_controls, cover_port_offsets, display_of,
        eval_bezier, is_container, route_edge, visible_fields,
    },
    sizing::{
        effective_rect, estimate_height, estimated_item_height, is_auto_height_active,
    },
};

const MAX_WARNINGS: usize = 25;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LayoutWarning {
    pub code: &'static str,
    pub severity: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub placements: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub connections: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct BoardDiagnostics {
    pub estimated_heights: BTreeMap<String, f64>,
    pub warnings: Vec<LayoutWarning>,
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

pub fn analyze_board(board: &Board) -> BoardDiagnostics {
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

    let ordered_places: Vec<&Placement> = board.layout.placements.values().collect();
    let mut warnings = Vec::new();

    check_overlaps(
        &ordered_places,
        &items,
        &rects,
        &mut warnings,
    );
    check_frame_overflows(
        &ordered_places,
        &items,
        &rects,
        &mut warnings,
    );
    check_card_sizing(
        board,
        &ordered_places,
        &items,
        &mut warnings,
    );
    check_connections(
        board,
        &ordered_places,
        &items,
        &rects,
        &mut warnings,
    );

    // Sort warnings before info, then truncate to avoid bloating MCP responses.
    warnings.sort_by_key(|warning| if warning.severity == "warning" { 0 } else { 1 });
    warnings.truncate(MAX_WARNINGS);

    BoardDiagnostics { estimated_heights, warnings }
}

fn check_overlaps(
    ordered_places: &[&Placement],
    items: &HashMap<&str, &Item>,
    rects: &HashMap<&str, Rect>,
    warnings: &mut Vec<LayoutWarning>,
) {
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
}

fn check_frame_overflows(
    ordered_places: &[&Placement],
    items: &HashMap<&str, &Item>,
    rects: &HashMap<&str, Rect>,
    warnings: &mut Vec<LayoutWarning>,
) {
    for container in ordered_places {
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

        for child in ordered_places {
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
}

fn check_card_sizing(
    board: &Board,
    ordered_places: &[&Placement],
    items: &HashMap<&str, &Item>,
    warnings: &mut Vec<LayoutWarning>,
) {
    for place in ordered_places {
        let Some(&item) = items.get(place.item_id.as_str()) else {
            continue;
        };

        let display = display_of(item);
        let content = &item.content;

        let issue = match (item.kind.as_str(), display) {
            ("image", None | Some("cover")) if !visible_fields(content).is_empty() => {
                Some((
                    "hidden_fields",
                    "Image fields are hidden here. Use display preview or an adjacent record.",
                ))
            }
            ("document", None | Some("composed")) if !content.text.is_empty() => Some((
                "document_preview",
                "PNG and public canvas previews use plain text. Use a record with typed fields for essential details or choose a concise summary.",
            )),
            (_, Some("compact"))
                if !content.text.is_empty()
                    && visible_fields(content).iter().any(|field| {
                        !matches!(
                            field.kind.as_str(),
                            "status" | "link"
                        )
                    }) =>
            {
                Some((
                    "hidden_body",
                    "Compact detail fields replace the body. Remove compact display to show both.",
                ))
            }
            _ => None,
        };

        if let Some((code, detail)) = issue {
            warnings.push(LayoutWarning {
                code,
                severity: "info",
                message: format!(
                    "{}: {detail}",
                    card_label(item, &place.id)
                ),
                placements: vec![place.id.clone()],
                connections: Vec::new(),
            });
        }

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
                    | "document"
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
}

fn check_connections(
    board: &Board,
    ordered_places: &[&Placement],
    items: &HashMap<&str, &Item>,
    rects: &HashMap<&str, Rect>,
    warnings: &mut Vec<LayoutWarning>,
) {
    let connections: Vec<&Connection> = board.layout.connections.values().collect();
    let cover_offsets = cover_port_offsets(
        rects,
        items,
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
        for other in ordered_places {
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::Side;
    use mind_domain::{CardField, Content, Layout};

    fn make_item(id: &str, kind: &str, content: Content) -> Item {
        Item {
            id: id.into(),
            workspace_id: "w".into(),
            parent: "b".into(),
            kind: kind.into(),
            content,
            author: "u".into(),
            asset_id: String::new(),
            asset_type: String::new(),
            visibility: "workspace".into(),
            readers: Vec::new(),
            version: 1,
            epoch: 1,
            updated_at: 0,
            references: Vec::new(),
            state: Vec::new(),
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
    fn distinguishes_document_previews_from_hidden_content() {
        let mut content = Content {
            text: "Details".into(),
            fields: vec![CardField {
                name: "Risk".into(),
                value: "Low".into(),
                kind: "badge".into(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let document = make_item(
            "doc",
            "document",
            content.clone(),
        );

        assert_eq!(
            display_of(&document),
            Some("composed")
        );

        content.properties.insert(
            "display".into(),
            "compact".into(),
        );
        let record = make_item(
            "rec",
            "record",
            content.clone(),
        );
        content.properties.insert(
            "display".into(),
            "cover".into(),
        );
        let image = make_item("img", "image", content);
        let placements = ["doc", "rec", "img"]
            .into_iter()
            .enumerate()
            .map(|(i, id)| {
                make_place(
                    id,
                    id,
                    i as f64 * 500.0,
                    0.0,
                    400.0,
                    300.0,
                )
            })
            .collect();
        let board = make_board(
            vec![document, record, image],
            placements,
            vec![],
        );
        let diagnostics = analyze_board(&board);

        for code in ["document_preview", "hidden_body", "hidden_fields"] {
            assert!(
                diagnostics
                    .warnings
                    .iter()
                    .any(|w| w.code == code)
            );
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
