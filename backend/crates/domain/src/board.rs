use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde::{Deserialize, Serialize};

use crate::{
    BlockColumn, BlockRow, CardField, CardNote, Error, Result, blocks::validate_link_at,
    check_id_at, format_path,
};

pub const KINDS: &[&str] = &[
    "board",
    "note",
    "document",
    "bookmark",
    "image",
    "file",
    "checklist",
    "shape",
    "drawing",
    "frame",
    "column",
    "list",
    "columns",
    "tabs",
    "tab_view",
    "collection",
    "record",
    "derivative",
    "text",
];

#[derive(
    schemars::JsonSchema, Default, Debug, Clone, Serialize, Deserialize, PartialEq,
)]
#[serde(default, deny_unknown_fields)]
pub struct Content {
    pub title: String,
    /// Card body text. Supports GFM Markdown, fenced code blocks (```lang) and unified diffs (```diff or ```diff lang) on records and notes; checklists use one task per line. Use real line breaks (JSON \n), never double-escaped literal \\n. Omit on documents when supplying markdown.
    pub text: String,
    /// Primary HTTP(S) source or bookmark URL.
    pub url: String,
    /// Card color: "paper", "lemon", "sky", "lime", "coral", "rose", or "ink". Omit for the kind default.
    pub color: String,
    /// Up to 64 short tags (used by search and collection filtering).
    pub tags: Vec<String>,
    /// Optional layout settings. See list_blocks for display, source icons, image crop and link targets.
    pub properties: HashMap<String, String>,
    /// Ordered entries for list and tabs blocks.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<BlockRow>,
    /// Side-by-side lists for a columns block.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub columns: Vec<BlockColumn>,
    /// Named, individually cited values on cards, notes, images and documents.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<CardField>,
    /// Names to show on the canvas, in display order. Empty shows every field.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub composition: Vec<String>,
    /// Notes shown in the inspector. Only unresolved actions contribute to the badge.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<CardNote>,
}

#[derive(schemars::JsonSchema, Default, PartialEq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ContentPatch {
    pub title: Option<String>,
    /// Replace card body text. Supports GFM Markdown, fenced code blocks (```lang) and unified diffs (```diff or ```diff lang); use real line breaks (JSON \n), never double-escaped literal \\n. Omit on documents when supplying markdown.
    pub text: Option<String>,
    /// Primary HTTP(S) source or bookmark URL.
    pub url: Option<String>,
    /// Card color: "paper", "lemon", "sky", "lime", "coral", "rose", or "ink".
    pub color: Option<String>,
    /// Replace all tags (up to 64).
    pub tags: Option<Vec<String>>,
    pub properties: Option<HashMap<String, String>>,
    pub rows: Option<Vec<BlockRow>>,
    pub columns: Option<Vec<BlockColumn>>,
    pub fields: Option<Vec<CardField>>,
    pub composition: Option<Vec<String>>,
    /// Replace notes with this complete list. Keep existing IDs and anchors. Use [] to clear.
    pub notes: Option<Vec<CardNote>>,
}

impl ContentPatch {
    pub fn merge(self, previous: Content) -> Content {
        Content {
            title: self.title.unwrap_or(previous.title),
            text: self.text.unwrap_or(previous.text),
            url: self.url.unwrap_or(previous.url),
            color: self.color.unwrap_or(previous.color),
            tags: self.tags.unwrap_or(previous.tags),
            properties: self.properties.unwrap_or(previous.properties),
            rows: self.rows.unwrap_or(previous.rows),
            columns: self.columns.unwrap_or(previous.columns),
            fields: self.fields.unwrap_or(previous.fields),
            composition: self.composition.unwrap_or(previous.composition),
            notes: self.notes.unwrap_or(previous.notes),
        }
    }
}

impl From<Content> for ContentPatch {
    fn from(content: Content) -> Self {
        Self {
            title: Some(content.title),
            text: Some(content.text),
            url: Some(content.url),
            color: Some(content.color),
            tags: Some(content.tags),
            properties: Some(content.properties),
            rows: Some(content.rows),
            columns: Some(content.columns),
            fields: Some(content.fields),
            composition: Some(content.composition),
            // Card edits can originate from a board summary with no notes.
            // Note mutations use an explicit patch.
            notes: None,
        }
    }
}

impl Content {
    pub fn validate(&self, kind: &str) -> Result<()> {
        self.validate_at(kind, "content")
    }

    pub fn validate_at(&self, kind: &str, prefix: &str) -> Result<()> {
        if self.title.len() > 1024
            || self.text.len() > 512_000
            || self.url.len() > 4096
            || self.color.len() > 32
            || self.tags.len() > 64
            || self.tags.iter().any(|s| s.len() > 80)
            || self.properties.len() > 64
            || self
                .properties
                .iter()
                .any(|(key, value)| key.len() > 128 || value.len() > 128_000)
        {
            return Err(Error::validation(format!(
                "{prefix}: card content exceeds the allowed size"
            )));
        }

        validate_link_at(
            &format_path(prefix, "url"),
            &self.url,
        )?;
        self.validate_fields_at(kind, prefix)?;
        self.validate_display_at(kind, prefix)?;

        self.validate_rows_at(kind, prefix)
    }
}

#[derive(schemars::JsonSchema, Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CardMaster {
    pub id: String,
    /// Exact current version to snapshot. Reject the operation if it has changed.
    pub version: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Item {
    pub note_count: u32,
    pub open_actions: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub master: Option<CardMaster>,
    pub id: String,
    pub workspace_id: String,
    pub parent: String,
    pub kind: String,
    pub content: Content,
    pub author: String,
    pub asset_id: String,
    pub visibility: String,
    pub readers: Vec<String>,
    pub version: u32,
    pub epoch: u32,
    pub updated_at: i64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub references: Vec<String>,
    #[serde(skip)]
    pub state: Vec<u8>,
}

impl Item {
    pub fn is_board(&self) -> bool {
        self.kind == "board"
    }

    pub fn can_read(&self, user: &str) -> bool {
        self.visibility == "workspace"
            || self.author == user
            || (self.visibility == "restricted" && self.readers.iter().any(|id| id == user))
    }
}

#[derive(schemars::JsonSchema, Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PanelTab {
    /// Stable key within this tab view, independent of the displayed label.
    pub id: String,
    pub label: String,
}

#[derive(schemars::JsonSchema, Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct CollectionView {
    pub name: String,
    pub search: String,
    pub media: String,
    pub tags: Vec<String>,
    pub status: String,
}

#[derive(schemars::JsonSchema, Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Placement {
    pub id: String,
    pub item_id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Wrap note, record or snapshot content at the placement width. Height is the fallback until measured.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub auto_height: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub collection_layout: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection_view: Option<CollectionView>,
    #[serde(default)]
    pub group_id: String,
    /// On a tab_view placement, supply 1 to 24 named tabs in order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tabs: Vec<PanelTab>,
    /// For a card inside a tab_view, set group_id to the container placement ID and tab_id to a tab key.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub tab_id: String,
    #[serde(default)]
    pub layer: i32,
}

impl Placement {
    pub fn validate(&self) -> Result<()> {
        self.validate_at("placement")
    }

    pub fn validate_at(&self, path: &str) -> Result<()> {
        check_id_at(
            &format_path(path, "id"),
            &self.id,
        )?;
        check_id_at(
            &format_path(path, "item_id"),
            &self.item_id,
        )?;

        if !(24.0..=50_000.0).contains(&self.width)
            || !(24.0..=50_000.0).contains(&self.height)
            || !(-1e7..=1e7).contains(&self.x)
            || !(-1e7..=1e7).contains(&self.y)
        {
            return Err(Error::validation(format!(
                "{path}: invalid placement geometry (x={}, y={}, width={}, height={}; width/height must be 24..=50000 and x/y in -1e7..=1e7)",
                self.x, self.y, self.width, self.height
            )));
        }

        if let Some(view) = &self.collection_view
            && (self.collection_layout.is_empty()
                || view.name.trim().is_empty()
                || view.name.chars().count() > 120
                || view.search.len() > 1024
                || view.status.len() > 1024
                || !matches!(
                    view.media.as_str(),
                    "" | "image" | "video" | "card"
                )
                || view.tags.len() > 64
                || view.tags.iter().any(|tag| tag.len() > 1024))
        {
            return Err(Error::validation(format!(
                "{path}.collection_view: invalid view name, layout or filters"
            )));
        }

        let mut keys = BTreeSet::new();

        if self.tabs.len() > 24
            || (!self.tabs.is_empty() && (self.width < 240. || self.height < 132.))
        {
            return Err(Error::validation(format!(
                "{path}: use up to 24 tabs in an area at least 240 by 132"
            )));
        }

        for (i, tab) in self.tabs.iter().enumerate() {
            let tab_path = format!("{path}.tabs[{i}]");
            if tab.id.trim().is_empty() || tab.id.len() > 80 || !keys.insert(&tab.id) {
                return Err(Error::validation(format!(
                    "{tab_path}.id: choose distinct non-empty tab keys up to 80 characters (got {:?})",
                    tab.id
                )));
            }

            crate::label(&tab.label).map_err(|_| {
                Error::validation(format!(
                    "{tab_path}.label: use a name between 1 and 120 characters"
                ))
            })?;
        }

        Ok(())
    }
}

#[derive(schemars::JsonSchema, Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Connection {
    pub id: String,
    pub source: String,
    pub target: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub semantic: bool,
    /// Optional source port height, from 0 (top) to 1 (bottom). Omit for automatic placement.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_offset: Option<f64>,
    /// Optional target port height, from 0 (top) to 1 (bottom). Omit for automatic placement.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_offset: Option<f64>,
}

#[derive(Default, Debug, Serialize, Clone)]
pub struct Layout {
    pub placements: BTreeMap<String, Placement>,
    pub connections: BTreeMap<String, Connection>,
}

impl Layout {
    pub fn validate_tabs(&self) -> Result<()> {
        for place in self.placements.values() {
            if place.group_id.is_empty() && place.tab_id.is_empty() {
                continue;
            }

            let panel = self
                .placements
                .get(&place.group_id)
                .filter(|p| !p.tabs.is_empty());

            if let Some(panel) = panel {
                if !place.tabs.is_empty()
                    || !panel
                        .tabs
                        .iter()
                        .any(|tab| tab.id == place.tab_id)
                {
                    return Err(Error::validation(format!(
                        "placement {}: tab_id {:?} does not match any tab on tab_view {}",
                        place.id, place.tab_id, panel.id
                    )));
                }

                if place.x < panel.x
                    || place.y < panel.y + 48.
                    || place.x + place.width > panel.x + panel.width + 0.001
                    || place.y + place.height > panel.y + panel.height + 0.001
                {
                    return Err(Error::validation(format!(
                        "placement {}: keep tab contents inside tab_view {} below the 48px header",
                        place.id, panel.id
                    )));
                }
            } else if !place.tab_id.is_empty() {
                return Err(Error::validation(format!(
                    "placement {}: tab_id {:?} requires group_id pointing to a tab_view placement",
                    place.id, place.tab_id
                )));
            }
        }

        Ok(())
    }

    pub fn retain(&mut self, visible: impl Fn(&Placement) -> bool) {
        self.placements
            .retain(|_, placement| visible(placement));

        let orphans: Vec<_> = self
            .placements
            .values()
            .filter(|place| {
                !place.group_id.is_empty() && !self.placements.contains_key(&place.group_id)
            })
            .map(|place| place.id.clone())
            .collect();

        for id in orphans {
            if let Some(place) = self.placements.get_mut(&id) {
                place.group_id.clear();
                place.tab_id.clear();
            }
        }

        self.connections.retain(|_, edge| {
            self.placements.contains_key(&edge.source)
                && self.placements.contains_key(&edge.target)
        });
    }
}

#[derive(schemars::JsonSchema, Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewItem {
    /// Required for derivatives. Provide only a composition and optional color in content.
    #[serde(default)]
    pub master: Option<CardMaster>,
    pub id: String,
    #[schemars(schema_with = "crate::kind_schema")]
    pub kind: String,
    pub content: Content,
    /// Document body with Markdown formatting, web citations and [card](mind://item/UUID) links. Omit content.text.
    #[serde(default)]
    pub markdown: Option<String>,
    #[serde(default)]
    pub asset_id: String,
    #[serde(default)]
    pub collection_item_ids: Vec<String>,
}

#[derive(schemars::JsonSchema, Default, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Changes {
    pub board_id: String,
    pub operation_id: String,
    pub create: Vec<NewItem>,
    pub place: Vec<Placement>,
    pub remove: Vec<String>,
    pub connect: Vec<Connection>,
    pub disconnect: Vec<String>,
}

#[derive(Debug, Default)]
pub struct CollectionPreview {
    pub count: u32,
    pub entries: Vec<CollectionEntry>,
}

#[derive(Debug)]
pub struct CollectionEntry {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub color: String,
}

#[derive(Debug, Serialize)]
pub struct Board {
    pub board: Item,
    pub items: Vec<Item>,
    pub ancestors: Vec<Item>,
    pub layout: Layout,
    pub can_edit: bool,
}

#[derive(Debug, Serialize)]
pub struct Revision {
    pub id: String,
    pub version: u32,
    pub actor: String,
    pub action: String,
    pub created_at: i64,
    pub preview: String,
}

#[derive(Debug, Serialize)]
pub struct Share {
    pub id: String,
    pub nested: bool,
    pub created_at: i64,
    pub url: String,
}

#[derive(schemars::JsonSchema, Default, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Search {
    /// Substring query matched against item titles and text. Omit or leave empty to list all matching items.
    pub query: String,
    /// Optional item kind filter (e.g. "board", "record", "document", "note").
    pub kind: String,
    /// Optional exact tag filter.
    pub tag: String,
    /// Zero-based pagination offset.
    pub offset: u32,
}

#[derive(Debug, Clone)]
pub struct Asset {
    pub id: String,
    pub workspace_id: String,
    pub uploader: String,
    pub name: String,
    pub media_type: String,
    pub size: i64,
}

#[derive(Debug, Clone)]
pub struct AssetUpload {
    pub asset_id: String,
    pub token: String,
    pub name: String,
    pub expires_at: i64,
}

#[derive(Debug, Clone)]
pub struct PendingAssetUpload {
    pub asset_id: String,
    pub workspace_id: String,
    pub user_id: String,
    pub name: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ItemUpdate {
    /// Item UUID to patch.
    pub id: String,
    /// Exact current item version from get_item (optimistic concurrency check).
    pub version: u32,
    /// Only supplied fields change. Arrays and maps replace their previous values.
    #[serde(default)]
    pub content: ContentPatch,
    /// Explicitly replace the document body with formatted Markdown (tables, task lists, footnotes, code/diff fences, [card](mind://item/UUID), ![image](mind://asset/UUID)). Use real line breaks (JSON \n), never double-escaped literal \\n. Omit content.text.
    pub markdown: Option<String>,
}

#[derive(Serialize)]
pub struct TreeEntry {
    pub id: String,
    pub parent: String,
    pub kind: String,
    pub title: String,
    pub version: u32,
    pub depth: i64,
}
