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
            "use":"Inline fenced code blocks (```lang) and unified diff views (```diff or ```diff lang) directly inside content.text on records, notes, snapshots and documents. Diff blocks render interactive Diff, Before and After tabs with Shiki syntax highlighting (including typespec/tsp and typescript/ts). Unknown languages use plain text.",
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
            "use":"Native rich text with an optional summary layout, typed fields, citations and linked cards. Omit content.text for Markdown. Supports headings, marks, lists, task lists (- [x]), GFM tables, blockquotes, footnotes ([^1]), fenced code blocks (```lang), inline diffs (```diff or ```diff lang), card links ([card](mind://item/UUID)) and uploaded images (![alt](mind://asset/UUID) or mind://item/UUID).",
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
            "File attachment with an uploaded asset_id",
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
        "instructions": "Pass kind and content to create_item with board_id. Replace UUID placeholders with accessible IDs. Omit properties.display for the standard layout. Set content.url with properties.source_label and properties.source_icon (link, globe, file, code, pen or none). For more named web sources add fields with kind link. A link omitted from composition stays accessible in the inspector. Use auto_height on a note, record or derivative placement to wrap with a fixed width. Height is the layout fallback. For batches, apply_changes accepts the same content and requires explicit placement dimensions.",
        "blocks": examples,
    })
}

pub(crate) fn dimensions(kind: &str, content: &Content) -> (f64, f64) {
    let display = content
        .properties
        .get("display")
        .map(String::as_str);

    match (kind, display) {
        ("tab_view", _) => (640., 418.),
        ("tabs", _) => {
            let width = content
                .rows
                .iter()
                .map(|row| row.label.chars().count() * 9 + 38)
                .sum::<usize>();

            (
                width.clamp(320, 1600) as f64,
                48.,
            )
        }
        ("list", _) => (
            340.,
            list_height(content.rows.len()),
        ),
        ("columns", _) => {
            let rows = content
                .columns
                .iter()
                .map(|column| column.rows.len())
                .max()
                .unwrap_or(0);
            let heading = if content.title.is_empty() { 0. } else { 40. };

            (
                340. * content.columns.len().max(2) as f64,
                list_height(rows) + heading,
            )
        }
        ("record" | "note", Some("compact")) => (320., 132.),
        ("record" | "note", _) if !content.fields.is_empty() => {
            let count = if content.composition.is_empty() {
                content.fields.len()
            } else {
                content.composition.len()
            };
            let body = if content.text.is_empty() { 0. } else { 58. };

            (
                320.,
                78. + body + (count as f64 * 32.),
            )
        }
        ("derivative", _) => (320., 196.),
        ("document", Some("summary")) => (480., 144.),
        ("bookmark", Some("destination")) => (160., 40.),
        ("image", Some("cover")) => (260., 420.),
        ("image", Some("preview")) => (320., 192.),
        _ => (252., 196.),
    }
}

fn list_height(rows: usize) -> f64 {
    (64. + rows as f64 * 40.).max(156.)
}
