use std::collections::BTreeMap;

use mind_domain::{
    CardMaster, Changes, Connection, Content, Error, NewItem, PanelTab, Placement, Result,
    check_id_at,
};
use rmcp::schemars::{self, JsonSchema};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct McpNewItem {
    /// Required for derivatives. Provide only a composition and optional color in content.
    #[serde(default)]
    pub master: Option<CardMaster>,
    /// Optional UUID or local symbolic ref (e.g. "$frame_ux", "$card_1") unique within this batch. Resolved UUIDs are returned in id_map.
    #[serde(default)]
    pub id: Option<String>,
    #[schemars(schema_with = "mind_domain::kind_schema")]
    pub kind: String,
    pub content: Content,
    /// Document body with Markdown formatting, web citations and [card](mind://item/UUID) (or mind://item/$ref) links. Use real line breaks (JSON \n), never double-escaped literal \\n. Omit content.text.
    #[serde(default)]
    pub markdown: Option<String>,
    #[serde(default)]
    pub asset_id: String,
    /// Existing item UUIDs or local $refs defined in create[].id within this batch.
    #[serde(default)]
    pub collection_item_ids: Vec<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct McpPlacement {
    /// Optional placement UUID or local symbolic ref (e.g. "$frame_ux_place"). Omit to let the server generate a UUID; supply an existing placement UUID to move or update it.
    #[serde(default)]
    pub id: Option<String>,
    /// Existing item UUID or a local $ref defined in create[].id within this batch.
    pub item_id: String,
    /// Unbounded canvas X coordinate (negative or positive; boards are infinite 2D canvases).
    pub x: f64,
    /// Unbounded canvas Y coordinate (negative or positive; boards are infinite 2D canvases).
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Wrap note, record or snapshot content at the placement width. Height is the fallback until measured.
    #[serde(default)]
    pub auto_height: bool,
    #[serde(default)]
    pub collection_layout: String,
    pub collection_view: Option<mind_domain::CollectionView>,
    /// Optional parent container placement UUID or local $ref defined in place[].id within this batch.
    #[serde(default)]
    pub group_id: String,
    /// On a tab_view placement, supply 1 to 24 named tabs in order.
    #[serde(default)]
    pub tabs: Vec<PanelTab>,
    /// For a card inside a tab_view, set group_id to the container placement ID (or $ref) and tab_id to a tab key.
    #[serde(default)]
    pub tab_id: String,
    /// Stacking order: 0 for cards (default), -1 for frames and columns.
    #[serde(default)]
    pub layer: i32,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct McpConnection {
    /// Optional edge UUID or local symbolic ref (e.g. "$edge_1"). Omit to let the server generate a UUID.
    #[serde(default)]
    pub id: Option<String>,
    /// Source placement UUID or local $ref defined in place[].id within this batch.
    pub source: String,
    /// Target placement UUID or local $ref defined in place[].id within this batch.
    pub target: String,
    /// Optional text label shown near the midpoint of the edge.
    #[serde(default)]
    pub label: String,
    /// True draws a solid accent edge and records a backlink between items; false (default) draws a dashed visual-only edge.
    #[serde(default)]
    pub semantic: bool,
    /// Optional source port height, from 0 (top) to 1 (bottom). Omit for automatic placement.
    #[serde(default)]
    pub source_offset: Option<f64>,
    /// Optional target port height, from 0 (top) to 1 (bottom). Omit for automatic placement.
    #[serde(default)]
    pub target_offset: Option<f64>,
}

#[derive(Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct McpChanges {
    /// Target board item UUID.
    pub board_id: String,
    /// Optional idempotency UUID. Omit to let the server generate one; supply a stable UUID to make retries idempotent (symbolic $refs and omitted IDs resolve deterministically from operation_id).
    pub operation_id: Option<String>,
    /// New items to create in this batch.
    pub create: Vec<McpNewItem>,
    /// Placements to add, move, or resize on the board.
    pub place: Vec<McpPlacement>,
    /// Placement UUIDs to remove from the board (underlying items are kept).
    pub remove: Vec<String>,
    /// Connections (edges) to add or update between placements.
    pub connect: Vec<McpConnection>,
    /// Connection (edge) UUIDs to remove from the board.
    pub disconnect: Vec<String>,
}

pub(crate) struct ResolvedChanges {
    pub changes: Changes,
    pub id_map: BTreeMap<String, String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum RefKind {
    Item,
    Placement,
    Connection,
}

impl RefKind {
    fn label(self) -> &'static str {
        match self {
            Self::Item => "item",
            Self::Placement => "placement",
            Self::Connection => "connection",
        }
    }

    fn source_hint(self) -> &'static str {
        match self {
            Self::Item => "create[].id",
            Self::Placement => "place[].id",
            Self::Connection => "connect[].id",
        }
    }
}

fn is_valid_symbolic_ref(value: &str) -> bool {
    let Some(rest) = value.strip_prefix('$') else {
        return false;
    };
    (1..=64).contains(&rest.len())
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

struct RefTable {
    namespace: Uuid,
    defined: BTreeMap<String, (String, RefKind, String)>,
    id_map: BTreeMap<String, String>,
}

impl RefTable {
    fn new(namespace: Uuid) -> Self {
        Self {
            namespace,
            defined: BTreeMap::new(),
            id_map: BTreeMap::new(),
        }
    }

    fn define(
        &mut self,
        path: &str,
        raw: Option<String>,
        kind: RefKind,
        auto_key: &str,
    ) -> Result<String> {
        let Some(value) = raw.filter(|v| !v.is_empty()) else {
            return Ok(Uuid::new_v5(
                &self.namespace,
                auto_key.as_bytes(),
            )
            .to_string());
        };

        if value.starts_with('$') {
            if !is_valid_symbolic_ref(&value) {
                return Err(Error::validation(format!(
                    "{path}: invalid symbolic ref {value:?} (use \"$\" followed by 1-64 letters, digits, \"_\", or \"-\")"
                )));
            }

            if let Some((_, prev_kind, prev_path)) = self.defined.get(&value) {
                let extra = if *prev_kind != kind {
                    format!(
                        "; use a distinct ref for the {} (e.g. {:?}) or omit {path}",
                        kind.label(),
                        format!("{value}_{}", kind.label())
                    )
                } else {
                    String::new()
                };
                return Err(Error::validation(format!(
                    "{path}: symbolic ref {value:?} is already defined at {prev_path}{extra}"
                )));
            }

            let resolved = Uuid::new_v5(
                &self.namespace,
                format!("ref:{value}").as_bytes(),
            )
            .to_string();
            self.defined.insert(
                value.clone(),
                (
                    resolved.clone(),
                    kind,
                    path.to_owned(),
                ),
            );
            self.id_map.insert(value, resolved.clone());
            return Ok(resolved);
        }

        check_id_at(path, &value)?;
        Ok(value)
    }

    fn resolve(&self, path: &str, value: &str, expected: RefKind) -> Result<String> {
        if value.is_empty() {
            return Ok(String::new());
        }

        if value.starts_with('$') {
            if !is_valid_symbolic_ref(value) {
                return Err(Error::validation(format!(
                    "{path}: invalid symbolic ref {value:?} (use \"$\" followed by 1-64 letters, digits, \"_\", or \"-\")"
                )));
            }

            let Some((uuid, actual_kind, def_path)) = self.defined.get(value) else {
                return Err(Error::validation(format!(
                    "{path}: unknown symbolic ref {value:?} (define it in {} within the same apply_changes call)",
                    expected.source_hint()
                )));
            };

            if *actual_kind != expected {
                return Err(Error::validation(format!(
                    "{path}: symbolic ref {value:?} refers to a {} (defined at {def_path}), expected a {} ref from {}",
                    actual_kind.label(),
                    expected.label(),
                    expected.source_hint()
                )));
            }

            return Ok(uuid.clone());
        }

        check_id_at(path, value)?;
        Ok(value.to_owned())
    }

    fn resolve_markdown_refs(&self, path: &str, markdown: String) -> Result<String> {
        const PREFIX: &str = "mind://item/$";
        if !markdown.contains(PREFIX) {
            return Ok(markdown);
        }

        let mut out = String::with_capacity(markdown.len());
        let mut rest = markdown.as_str();

        while let Some(pos) = rest.find(PREFIX) {
            out.push_str(&rest[..pos]);
            let after = &rest[pos + "mind://item/".len()..];
            let token_len = after
                .bytes()
                .enumerate()
                .take_while(|&(idx, b)| {
                    (idx == 0 && b == b'$')
                        || (idx > 0
                            && (b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
                })
                .count();
            let token = &after[..token_len];
            let resolved = self.resolve(path, token, RefKind::Item)?;
            out.push_str("mind://item/");
            out.push_str(&resolved);
            rest = &after[token_len..];
        }

        out.push_str(rest);
        Ok(out)
    }
}

pub(crate) fn resolve(input: McpChanges) -> Result<ResolvedChanges> {
    check_id_at("board_id", &input.board_id)?;

    let op_uuid = match input.operation_id.filter(|v| !v.is_empty()) {
        Some(raw) => {
            check_id_at("operation_id", &raw)?;
            Uuid::try_parse(&raw).expect("validated UUID")
        }
        None => Uuid::new_v4(),
    };
    let operation_id = op_uuid.to_string();
    let namespace = Uuid::new_v5(
        &op_uuid,
        input.board_id.as_bytes(),
    );
    let mut refs = RefTable::new(namespace);

    // Pass 1: define all newly created item, placement, and connection IDs.
    let mut item_ids = Vec::with_capacity(input.create.len());
    for (i, item) in input.create.iter().enumerate() {
        let id = refs.define(
            &format!("create[{i}].id"),
            item.id.clone(),
            RefKind::Item,
            &format!("create:{i}"),
        )?;
        item_ids.push(id);
    }

    let mut place_ids = Vec::with_capacity(input.place.len());
    for (i, place) in input.place.iter().enumerate() {
        let id = refs.define(
            &format!("place[{i}].id"),
            place.id.clone(),
            RefKind::Placement,
            &format!("place:{i}"),
        )?;
        place_ids.push(id);
    }

    let mut edge_ids = Vec::with_capacity(input.connect.len());
    for (i, edge) in input.connect.iter().enumerate() {
        let id = refs.define(
            &format!("connect[{i}].id"),
            edge.id.clone(),
            RefKind::Connection,
            &format!("connect:{i}"),
        )?;
        edge_ids.push(id);
    }

    // Pass 2: resolve all references inside create[], place[], connect[], remove[], disconnect[].
    let mut create = Vec::with_capacity(input.create.len());
    for (i, mut item) in input.create.into_iter().enumerate() {
        let id = item_ids[i].clone();

        for (k, cid) in item.collection_item_ids.iter_mut().enumerate() {
            *cid = refs.resolve(
                &format!("create[{i}].collection_item_ids[{k}]"),
                cid,
                RefKind::Item,
            )?;
        }

        for (r, row) in item.content.rows.iter_mut().enumerate() {
            row.item_id = refs.resolve(
                &format!("create[{i}].content.rows[{r}].item_id"),
                &row.item_id,
                RefKind::Item,
            )?;
            row.board_id = refs.resolve(
                &format!("create[{i}].content.rows[{r}].board_id"),
                &row.board_id,
                RefKind::Item,
            )?;
            row.frame_id = refs.resolve(
                &format!("create[{i}].content.rows[{r}].frame_id"),
                &row.frame_id,
                RefKind::Item,
            )?;
        }

        for (c, col) in item.content.columns.iter_mut().enumerate() {
            for (r, row) in col.rows.iter_mut().enumerate() {
                row.item_id = refs.resolve(
                    &format!("create[{i}].content.columns[{c}].rows[{r}].item_id"),
                    &row.item_id,
                    RefKind::Item,
                )?;
                row.board_id = refs.resolve(
                    &format!("create[{i}].content.columns[{c}].rows[{r}].board_id"),
                    &row.board_id,
                    RefKind::Item,
                )?;
                row.frame_id = refs.resolve(
                    &format!("create[{i}].content.columns[{c}].rows[{r}].frame_id"),
                    &row.frame_id,
                    RefKind::Item,
                )?;
            }
        }

        for key in [
            "start_frame_id",
            "mobile_focus_id",
            "sections_id",
            "legend_id",
            "board_id",
            "item_id",
        ] {
            if let Some(value) = item.content.properties.get_mut(key)
                && !value.is_empty()
            {
                *value = refs.resolve(
                    &format!("create[{i}].content.properties.{key}"),
                    value,
                    RefKind::Item,
                )?;
            }
        }

        if let Some(markdown) = item.markdown.take() {
            item.markdown = Some(refs.resolve_markdown_refs(
                &format!("create[{i}].markdown"),
                markdown,
            )?);
        }

        create.push(NewItem {
            master: item.master,
            id,
            kind: item.kind,
            content: item.content,
            markdown: item.markdown,
            asset_id: item.asset_id,
            collection_item_ids: item.collection_item_ids,
        });
    }

    let mut place = Vec::with_capacity(input.place.len());
    for (i, entry) in input.place.into_iter().enumerate() {
        if entry.item_id.is_empty() {
            return Err(Error::validation(format!(
                "place[{i}].item_id: expected an item UUID or symbolic ref, got \"\""
            )));
        }
        let item_id = refs.resolve(
            &format!("place[{i}].item_id"),
            &entry.item_id,
            RefKind::Item,
        )?;
        let group_id = refs.resolve(
            &format!("place[{i}].group_id"),
            &entry.group_id,
            RefKind::Placement,
        )?;
        place.push(Placement {
            id: place_ids[i].clone(),
            item_id,
            x: entry.x,
            y: entry.y,
            width: entry.width,
            height: entry.height,
            auto_height: entry.auto_height,
            collection_layout: entry.collection_layout,
            collection_view: entry.collection_view,
            group_id,
            tabs: entry.tabs,
            tab_id: entry.tab_id,
            layer: entry.layer,
        });
    }

    let mut connect = Vec::with_capacity(input.connect.len());
    for (i, edge) in input.connect.into_iter().enumerate() {
        if edge.source.is_empty() {
            return Err(Error::validation(format!(
                "connect[{i}].source: expected a placement UUID or symbolic ref, got \"\""
            )));
        }
        if edge.target.is_empty() {
            return Err(Error::validation(format!(
                "connect[{i}].target: expected a placement UUID or symbolic ref, got \"\""
            )));
        }
        let source = refs.resolve(
            &format!("connect[{i}].source"),
            &edge.source,
            RefKind::Placement,
        )?;
        let target = refs.resolve(
            &format!("connect[{i}].target"),
            &edge.target,
            RefKind::Placement,
        )?;
        connect.push(Connection {
            id: edge_ids[i].clone(),
            source,
            target,
            label: edge.label,
            semantic: edge.semantic,
            source_offset: edge.source_offset,
            target_offset: edge.target_offset,
        });
    }

    for (i, id) in input.remove.iter().enumerate() {
        check_id_at(&format!("remove[{i}]"), id)?;
    }

    for (i, id) in input.disconnect.iter().enumerate() {
        check_id_at(
            &format!("disconnect[{i}]"),
            id,
        )?;
    }

    Ok(ResolvedChanges {
        changes: Changes {
            board_id: input.board_id,
            operation_id,
            create,
            place,
            remove: input.remove,
            connect,
            disconnect: input.disconnect,
        },
        id_map: refs.id_map,
    })
}
