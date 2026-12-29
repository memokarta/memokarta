use mind_domain::{Content, KINDS};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize, rmcp::schemars::JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
#[serde(deny_unknown_fields)]
pub(crate) struct Catalog {
    /// Optional kind, layout or keyword, for example columns, tabs, source, status or cover.
    pub query: Option<String>,
}

pub(crate) fn list(request: Catalog) -> Value {
    let mut examples = vec![
        json!({
            "kind":"record",
            "auto_height":true,
            "use":"Composable card or note. Order or hide fields with composition. Empty shows all. Each field can cite a source_url with an optional source_label. Types are text, status, badge, code, link, solid or dashed. Use short_value for optional canvas text. Tones are neutral, green, blue or red.",
            "content":{"title":"Overview","color":"paper","fields":[
                {"name":"Status","kind":"status","value":"Approved","tone":"green","source_label":"Review","source_url":"https://example.org/review"},
                {"name":"Version","kind":"code","value":"1.0"},
                {"name":"Spec","kind":"link","value":"https://example.org/spec"}
            ],"composition":["Status","Version","Spec"]}
        }),
        json!({
            "kind":"record",
            "use":"Inline fenced code blocks (```lang) and unified diff views (```diff or ```diff lang) directly inside content.text on records, notes, snapshots and documents. Canvas snippets preview up to six lines. In the editor diff blocks render interactive Diff, Before and After tabs with Shiki syntax highlighting (including typespec/tsp and typescript/ts). Unknown languages use plain text.",
            "content":{"title":"Settings","text":"Updated pool size:\n\n```diff yaml\n-size: 4\n+size: 8\n```"}
        }),
        json!({
            "kind":"record",
            "use":"Attach notes to any card. Use info for context or action for a resolvable task. Only open actions count toward the badge. Supply attribution and a source_url with optional source_label. For a line note add anchor with target text and a one-based line number in content.text (including lines inside fenced code and diff blocks). MemoKarta captures the quote. get_item returns note IDs and flags detached lines. update_item replaces content.notes as a list, so preserve existing entries and IDs. set_note_resolved resolves or reopens one action. Board summaries show note_count and open_actions.",
            "content":{"title":"Checklist","text":"First step\nSecond step","notes":[
                {"kind":"info","text":"See the guide","source_url":"https://example.org/guide","source_label":"Guide"},
                {"kind":"action","text":"Confirm this step","anchor":{"target":"text","line":2}}
            ]}
        }),
        json!({
            "kind":"derivative",
            "use":"Read-only snapshot of a record or note at its current version. Use get_item first. Only the displayed field order, subset and color are editable. A snapshot has its own notes. A later master edit leaves the copy unchanged.",
            "master":{"id":"<master item UUID>","version":1},
            "content":{"composition":["Status","Version"]}
        }),
        json!({
            "kind": "list",
            "use": "Ordered rows of text or links. A row is a label with at most one url, item_id, board_id or frame_id.",
            "content": {"title": "Requirements", "rows": [
                {"label": "Design", "url": "https://example.org/design"},
                {"label": "Findings", "item_id": "<item UUID>"},
                {"label": "Pending review"}
            ]}
        }),
        json!({
            "kind": "columns",
            "use": "Side-by-side titled lists. Use up to 8 columns and 256 total rows.",
            "content": {"columns": [
                {"title": "Requirements", "rows": [{"label": "Brief", "url": "https://example.org/brief"}]},
                {"title": "Decisions", "rows": [{"label": "Review", "item_id": "<item UUID>"}]}
            ]}
        }),
        json!({
            "kind":"tab_view",
            "use":"Bounded area on one canvas. Only its contents switch. Pass tabs on create_item or the placement. Put ordinary cards inside with group_id = tab view placement ID and tab_id = stable key. Use board coordinates within its bounds below the 48px header. Update tab labels and order with apply_changes.place. Move children before removing an occupied tab.",
            "tabs":[{"id":"before","label":"Before"},{"id":"after","label":"After"}],
            "content":{"title":"Comparison"},
            "child_example":{"kind":"note","content":{"text":"First version"},"group_id":"<container placement UUID>","tab_id":"before"}
        }),
        json!({
            "kind": "tabs",
            "use": "Switch boards or focus a frame on the current board. Use frame item IDs. Place the same tabs item on each board with apply_changes.place. Up to 24 tabs.",
            "content": {"title": "Views", "rows": [
                {"label": "Overview", "board_id": "<board UUID>"},
                {"label": "Detail", "frame_id": "<frame UUID>"}
            ]}
        }),
        json!({
            "kind":"record",
            "use":"Compact layout for a card or note. Fields are shown inline, with statuses beside the source. Field names become table headings. Set composition to choose fields and their order. The inspector retains every full value, including fields hidden on the canvas.",
            "content":{"title":"Field guide","color":"paper","url":"https://example.org/guide",
                "properties":{"display":"compact","source_label":"Guide","source_icon":"file"},
                "fields":[
                    {"name":"Edition","kind":"badge","value":"2nd","tone":"blue"},
                    {"name":"Location","kind":"code","value":"shelf/section/4","short_value":"Section 4"},
                    {"name":"Availability","kind":"status","value":"Available","tone":"green"}
                ],
                "composition":["Edition","Location","Availability"]
            }
        }),
        json!({
            "kind":"document",
            "use":"Long-form reading in the inspector. Signed-in canvas previews show rich content and typed fields. PNG and public previews use plain body text. Summary display shows a two-line abstract plus fields. Prefer records for details that must be visible at a glance. Omit content.text for Markdown. Supports headings, marks, lists, task lists (- [x]), GFM tables, blockquotes, footnotes ([^1]), fenced code blocks (```lang), inline diffs (```diff or ```diff lang), card links ([card](mind://item/UUID)) and uploaded images (![alt](mind://asset/UUID) or mind://item/UUID).",
            "content":{"title":"Findings","properties":{"display":"summary","summary":"A concise conclusion"}},
            "markdown":"## Finding\n\n[Source](https://example.org) and [card](mind://item/<item UUID>)"
        }),
        json!({
            "kind":"bookmark",
            "use":"Button destination. Choose properties.board_id, properties.item_id or content.url. Set active to the string true to highlight.",
            "content":{"title":"Overview","properties":{"display":"destination","board_id":"<board UUID>"}}
        }),
        json!({
            "kind":"image",
            "use":"Image cover with clickable heading and spaced connections. image_position sets the vertical crop (0% to 100%). Set source_offset or target_offset on an edge (0 to 1) to choose a height. Points near the heading or rounded corners stay on the image edge.",
            "asset_id":"<uploaded asset UUID>",
            "content":{"title":"Sketch","url":"https://example.org/sketch","properties":{"display":"cover","image_position":"0%","source_icon":"pen"}}
        }),
        json!({
            "kind":"image",
            "use":"Preview with a thumbnail, named fields and a link below the image. Choose item_id, board_id or link_url. The link shows link_label or the visible fields. The primary source uses content.url.",
            "asset_id":"<uploaded asset UUID>",
            "content":{"title":"Preview","properties":{"display":"preview","image_position":"40%","item_id":"<item UUID>","link_label":"Open guide"},
                "fields":[{"name":"Edition","kind":"badge","value":"2nd","tone":"blue"}]}
        }),
        json!({
            "kind":"collection",
            "use":"Searchable table of existing cards, filtered by status. Tags include additional matches.",
            "collection_item_ids":["<item UUID>"],
            "content":{"title":"Catalog"}
        }),
    ];

    for (kind, usage) in [
        (
            "board",
            "Nested canvas. Set content.properties.start_frame_id to a placed frame item UUID. Set mobile_focus_id to an item on this canvas for an optional phone starting view. Pin a legend using sections_id for a list or columns of frame_id links and legend_id for a record with status, solid and dashed fields. Fit board shows everything.",
        ),
        ("note", "Sticky note"),
        (
            "text",
            "Free-standing text label",
        ),
        (
            "frame",
            "Named area for grouping placements and focusing a tab",
        ),
        (
            "column",
            "Vertical container for card placements, distinct from columns of rows",
        ),
        (
            "checklist",
            "One task per line, prefix completed tasks with [x]",
        ),
        (
            "file",
            "File attachment with an uploaded asset_id. Audio and video play inline. Use 480 × 310 for landscape video or 340 × 108 for audio.",
        ),
        (
            "shape",
            "Set properties.shape to ellipse, rectangle or diamond",
        ),
        (
            "drawing",
            "Freehand stroke with properties.path and properties.box",
        ),
    ] {
        examples.push(json!({"kind":kind, "use":usage}));
    }

    let needle = request
        .query
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    examples.retain(|entry| {
        entry
            .to_string()
            .to_lowercase()
            .contains(&needle)
    });

    for entry in &mut examples {
        let kind = entry["kind"].as_str().unwrap_or_default();
        let content = serde_json::from_value(entry["content"].clone()).unwrap_or_default();
        let (width, height) = dimensions(kind, &content);
        entry["width"] = json!(width);
        entry["height"] = json!(height);
    }

    json!({
        "kinds": KINDS,
        "board_examples": board_examples(&needle),
        "design": "Start with the decision or question. Group related records in frames. Put comparable facts in the same field order. Use status for state, badges for key quantities, code for identifiers and links for evidence. Keep scope and checks visible. Use color sparingly and pair it with text. Connect actual dependencies or clearly designated sequence. Render the overview and a frame, then revise repetitive text walls, weak hierarchy, and ambiguous arrows even when geometry passes.",
        "instructions": "Pass kind and content to create_item with board_id. Replace UUID placeholders with accessible IDs. Boards are infinite 2D canvases (unbounded positive and negative coordinates): spread sections and cards with generous breathing room, and freely move, resize, or reorganize placements into open space instead of crowding. Omit properties.display for the standard layout. Set content.url with properties.source_label and properties.source_icon (link, globe, file, code, pen or none). For more named web sources add fields with kind link. A link omitted from composition stays accessible in the inspector. Use auto_height on a note, record or derivative placement to wrap with a fixed width; omitting height in create_item computes a content-aware height estimate. For batches, use small incremental apply_changes calls (~10-15 items or one frame/section per call) with explicit placement dimensions; omit operation_id/place[].id/connect[].id or use short local $ref aliases (e.g. \"$frame_1\", \"$card_1\") instead of hand-typing UUIDs (resolved UUIDs return in id_map). Create target frames before or in the same batch as navigation rows referencing frame_id. For local images/files, always prefer create_asset_upload over base64 in upload_asset. Check layout_warnings returned by create_item, apply_changes, and get_board, and call render_board or render_item to inspect layouts visually.",
        "layout_guide": {
            "canvas": "Boards are infinite 2D canvases with unbounded positive and negative coordinates; users pan, zoom, and jump between frames. Never cram or squeeze cards into a fixed viewport or tight bounding box. Leave generous whitespace (>=32-48px between sibling cards, >=80-120px for connected cards, >=120-240px between top-level frames/sections). When adding content, fixing overlaps, or tidying a board, freely move and reorganize placements or expand frames into open space via apply_changes.place instead of squeezing into cramped gaps.",
            "batching": "Build multi-section boards incrementally in small apply_changes calls (~10-15 items or 1 frame per batch) instead of one giant payload. Create frames first, then populate cards and navigation blocks. Use local $ref aliases (e.g. \"$frame_ux\", \"$frame_ux_place\") or omit place[].id/connect[].id/operation_id to avoid UUID typos.",
            "connectors": "Default flow is left-to-right (source exits Right, target enters Left). Standard cards without explicit source_offset/target_offset also auto-route Right-to-Left (Left -> Right) and vertically (Bottom -> Top or Top -> Bottom) when aligned. Cover images and edges with explicit source_offset or target_offset always anchor source on Right and target on Left, so place source left of target for those. Leave at least 80px between connected cards, or 120px when edges have labels.",
            "sizing": "Set auto_height: true on note, record, or derivative placements with multi-line text so they wrap without clipping; use the returned estimated_height when sizing surrounding frames or spacing cards below them. Keep summary and compact cards near their default heights (118-156px) to avoid excess vertical space.",
            "frames": "Frames and columns render at layer -1 with a ~44px top title bar. Place children at y >= frame.y + 56 with at least 24px side and bottom margin, and set group_id to the frame placement ID so children stay grouped.",
            "inspection": "Call render_board (default show_diagnostics: false produces a clean user-facing preview; set include_warnings: false to omit diagnostic metadata, or show_diagnostics: true to draw visual overlap/overflow overlays) or render_item to preview cards."
        },
        "blocks": examples,
    })
}

pub(crate) fn dimensions(kind: &str, content: &Content) -> (f64, f64) {
    mind_render::dimensions(kind, content)
}

fn board_examples(needle: &str) -> Vec<Value> {
    let recipes = [
        (
            "Roadmap",
            ["Measure", "Validate", "Roll out"],
            "Pilot before rollout",
            ["Baseline", "Pilot", "Release"],
            [
                "Measure current errors",
                "Enable for one team",
                "Expand in stages",
            ],
            ["Baseline saved", "Error rate stable", "Rollback verified"],
            ["enables", "gates"],
            false,
        ),
        (
            "Dependency graph",
            ["Prerequisite", "Consumer", "Consumer"],
            "What blocks shipping?",
            ["Schema", "Client", "Service"],
            [
                "Freeze required fields",
                "Generate types",
                "Validate requests",
            ],
            ["Contract approved", "Build passes", "Fixtures pass"],
            ["generates", "constrains"],
            true,
        ),
        (
            "Architecture diagram",
            ["Client", "Service", "Storage"],
            "Order submission",
            ["Web client", "Orders API", "Order store"],
            [
                "POST /orders",
                "Validate and deduplicate",
                "Commit atomically",
            ],
            [
                "Retry with same key",
                "Reject invalid totals",
                "Unique order ID",
            ],
            ["HTTPS", "transaction"],
            false,
        ),
        (
            "Technical specification",
            ["Request", "Success", "Error"],
            "Data contract for course progress",
            ["GET /progress", "200 response", "404 response"],
            ["course_id: UUID", "percent: integer", "code: string"],
            ["Authenticated learner", "Range 0 to 100", "COURSE_MISSING"],
            ["found", "missing"],
            true,
        ),
    ];

    let mut examples = Vec::new();

    for (name, roles, title, labels, actions, checks, edges, branch) in recipes {
        let mut create =
            vec![json!({"id":"$section","kind":"frame","content":{"title":title}})];
        let mut place = vec![json!({
            "id":"$frame","item_id":"$section","x":0,"y":0,"layer":-1,
            "width":if branch { 900 } else { 1420 },
            "height":if branch { 620 } else { 340 },
        })];
        let mut connect = Vec::new();

        for i in 0..3 {
            let item = format!("$item{i}");
            let card = format!("$card{i}");
            let x = if branch && i == 2 { 510 } else { 30 + 480 * i };
            let y = if branch { [210, 70, 350][i] } else { 70 };

            create.push(json!({
                "id":item,"kind":"record","content":{
                    "title":labels[i],
                    "fields":[
                        {"name":"Role","kind":"badge","tone":if i == 0 {"blue"} else {"green"},"value":roles[i]},
                        {"name":"Scope","kind":if name == "Technical specification" {"code"} else {"text"},"value":actions[i]},
                        {"name":"Check","kind":"text","value":checks[i]}
                    ],
                    "composition":["Role","Scope","Check"]
                }
            }));
            place.push(json!({
                "id":card,"item_id":item,"group_id":"$frame","x":x,"y":y,
                "width":360,"height":220,"auto_height":true
            }));

            if i > 0 {
                let source = if branch { 0 } else { i - 1 };

                connect.push(json!({
                    "source":format!("$card{source}"),"target":card,"label":edges[i-1]
                }));
            }
        }

        let example = json!({
            "name":name,
            "apply_changes":{"board_id":"<board UUID>","create":create,"place":place,"connect":connect}
        });

        if example
            .to_string()
            .to_lowercase()
            .contains(needle)
        {
            examples.push(example);
        }
    }

    examples
}
