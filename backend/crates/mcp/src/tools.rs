use base64::{Engine, engine::general_purpose::STANDARD};
use mind_domain::{
    Changes, Content, ContentPatch, Error, Item, NewItem, Placement, Result, Search, id,
};
use rmcp::{
    model::{JsonObject, Tool, ToolAnnotations},
    schemars::{self, JsonSchema},
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::{
    Mind,
    render::{RenderBoard, RenderItem},
};
use mind_render::{
    RenderOutput, analyze_board, default_width, effective_rect, estimate_height,
    estimated_item_height,
};

pub(crate) enum ToolOutput {
    Json(Value),
    Rendered(RenderOutput),
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Empty {}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct WorkspaceTarget {
    /// Workspace UUID from list_workspaces. Defaults to Personal for account connections.
    workspace_id: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
struct WorkspaceSearch {
    /// Workspace UUID from list_workspaces. Defaults to Personal for account connections.
    workspace_id: Option<String>,
    #[serde(flatten)]
    search: Search,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct MoveBoards {
    /// Board UUIDs from any editable workspaces. Descendants move automatically.
    board_ids: Vec<String>,
    /// Move to this workspace's Home. Omit when specifying a destination board.
    destination_workspace_id: Option<String>,
    /// Move into this board instead of a workspace Home.
    destination_board_id: Option<String>,
    /// Validate and count the move without changing anything.
    #[serde(default)]
    dry_run: bool,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Target {
    /// Target item, board, or collection UUID.
    id: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Create {
    board_id: String,
    /// Reuse this UUID for safe retries.
    operation_id: Option<String>,
    /// Use list_blocks for supported layouts, examples and dimensions.
    #[schemars(schema_with = "mind_domain::kind_schema")]
    kind: String,
    content: Content,
    /// Required for kind derivative. Copy this exact card version. Only color and composition can differ. Notes belong to the snapshot.
    master: Option<mind_domain::CardMaster>,
    /// Document Markdown with headings, emphasis, lists, task lists, GFM tables, footnotes, code/diff fences, [web citations](https://example.org), [cards](mind://item/UUID), and ![images](mind://asset/UUID). Use real line breaks (JSON \n), never double-escaped literal \\n. Omit content.text.
    markdown: Option<String>,
    asset_id: Option<String>,
    /// Existing items to include when creating a collection.
    #[serde(default)]
    collection_item_ids: Vec<String>,
    /// Both coordinates are needed to opt out of automatic placement. Coordinates are unbounded on an infinite 2D canvas (negative or positive).
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    /// For records, notes and snapshots, use true to wrap at fixed width and fit height to content.
    #[serde(default)]
    auto_height: bool,
    /// A tab_view's local tabs. Use stable IDs such as "before" and "after".
    #[serde(default)]
    tabs: Vec<mind_domain::PanelTab>,
    /// Parent placement ID, e.g. for a card inside a tab_view.
    group_id: Option<String>,
    /// Target tab key. Coordinates are absolute board coordinates.
    tab_id: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct BatchUpdate {
    /// Up to 100 distinct items in one workspace. All versions must match.
    updates: Vec<mind_domain::ItemUpdate>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct BatchRead {
    /// Up to 50 item UUIDs in response order.
    ids: Vec<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct BoardTree {
    /// Root board UUID, such as a Home ID from list_workspaces.
    board_id: String,
    /// Include non-board items in the outline.
    #[serde(default)]
    include_items: bool,
    /// Continue with next_offset from the previous page.
    #[serde(default)]
    offset: u32,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct CopyBoards {
    /// Distinct source board UUIDs from one workspace, without overlapping subtrees.
    board_ids: Vec<String>,
    /// Existing board UUID, including a workspace Home board.
    destination_board_id: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct ResolveNote {
    /// Card ID and current version from get_item.
    id: String,
    version: u32,
    /// ID of an existing action note on this card.
    note_id: String,
    /// True to resolve. False to reopen.
    resolved: bool,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Restore {
    id: String,
    version: u32,
    revision_id: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct DeleteUnused {
    id: String,
    version: u32,
    /// Required for images and files. Use the exact asset_id from get_item.
    asset_id: Option<String>,
    /// Must be true. The item and its version history will be permanently deleted.
    confirm: bool,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct CreateUpload {
    /// Workspace UUID from list_workspaces. Defaults to Personal for account connections.
    workspace_id: Option<String>,

    /// File name shown in MemoKarta, 1 to 120 characters.
    name: String,
    /// Optional file size in bytes (1 to 67108864) for early validation.
    size_bytes: Option<u64>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Upload {
    /// Workspace UUID from list_workspaces. Defaults to Personal for account connections.
    workspace_id: Option<String>,

    /// File name shown in MemoKarta, 1 to 120 characters.
    name: String,
    /// Public HTTPS URL for MemoKarta to fetch directly (up to 64 MB). Supply either url or base64, not both.
    url: Option<String>,
    /// Fallback inline base64 data for small payloads when neither create_asset_upload nor url is available. Supply either url or base64, not both.
    base64: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct CollectionChange {
    /// Collection item UUID.
    id: String,
    /// Existing item UUIDs to add to the collection.
    #[serde(default)]
    add: Vec<String>,
    /// Existing item UUIDs to remove from the collection.
    #[serde(default)]
    remove: Vec<String>,
}

fn tool<T: JsonSchema + 'static>(name: &'static str, description: &'static str) -> Tool {
    Tool::new(
        name,
        description,
        JsonObject::new(),
    )
    .with_input_schema::<T>()
}

fn args<T: DeserializeOwned>(input: Value) -> Result<T> {
    serde_path_to_error::deserialize(input).map_err(|err| {
        let path = err.path().to_string();
        let inner = err.into_inner();
        if path.is_empty() || path == "." {
            Error::validation(format!(
                "Invalid tool arguments: {inner}"
            ))
        } else {
            Error::validation(format!(
                "Invalid tool arguments at {path}: {inner}"
            ))
        }
    })
}

pub(crate) fn item_result(item: Item, backlinks: Vec<Item>) -> Result<Value> {
    let sources = if item.kind == "document" {
        mind_collaboration::document_sources(&item.state)?
    } else {
        Default::default()
    };

    Ok(json!({"item": item, "backlinks": backlinks, "sources": sources}))
}

impl Mind {
    pub(crate) async fn workspaces(&self) -> Result<Vec<mind_domain::Workspace>> {
        let mut spaces = self
            .app
            .workspaces(&self.connection.user)
            .await?;

        spaces.retain(|space| {
            space.role.can_edit()
                && (self.connection.account_access
                    || space.id == self.connection.workspace_id)
        });

        Ok(spaces)
    }

    pub(crate) fn tools(&self) -> Vec<Tool> {
        let mut available = vec![
            tool::<crate::catalog::Catalog>(
                "list_blocks",
                "Discover native card kinds, layouts, local tab views, navigation, lists, columns, fields, comparisons, line notes, actions, sources, connector/sizing guidelines and examples for create_item and apply_changes. Optionally filter by keyword.",
            )
            .with_annotations(ToolAnnotations::new().read_only(true)),
            tool::<Target>(
                "get_collection",
                "Read the visible cards in a collection, including tag matches.",
            ),
            tool::<Empty>(
                "list_workspaces",
                "List accessible workspaces with IDs, roles and Home board IDs for this connection.",
            ).with_annotations(ToolAnnotations::new().read_only(true)),
            tool::<WorkspaceTarget>(
                "get_workspace",
                "Get the authorized workspace, home board, and current permissions.",
            ),
            tool::<WorkspaceSearch>(
                "search",
                "Search accessible items by text, kind or tag. Use kind board to list boards.",
            ),
            tool::<Target>(
                "get_board",
                "Read a board by ID, including its cards, placement geometry, links, ancestors, estimated auto_height sizes, and any layout_warnings.",
            ),
            tool::<RenderBoard>(
                "render_board",
                "Render a visible board or a specific frame to a clean PNG preview image (suitable for showing to users or visual inspection). Leave show_diagnostics false (default) for a clean image, or set show_diagnostics true to draw visual overlap/overflow/clipping overlays. Set include_warnings false to omit diagnostic metadata.",
            )
            .with_annotations(ToolAnnotations::new().read_only(true)),
            tool::<RenderItem>(
                "render_item",
                "Render a single accessible card or item to a clean PNG preview image (standalone or at its board placement dimensions) for previewing to users or inspecting readability, wrapping, clipping, and styling.",
            )
            .with_annotations(ToolAnnotations::new().read_only(true)),
            tool::<BoardTree>(
                "get_board_tree",
                "Read the visible ownership tree as a compact outline with IDs, parents, titles, depths and versions. Includes unplaced descendants. Defaults to boards only, 500 entries per page.",
            ).with_annotations(ToolAnnotations::new().read_only(true)),
            tool::<BatchRead>(
                "get_items",
                "Read up to 50 items, including backlinks and document sources, in input order. All items must be accessible.",
            ).with_annotations(ToolAnnotations::new().read_only(true)),
            tool::<Target>(
                "get_item",
                "Read one item with its source, properties, current version, backlinks and notes.",
            ),
            tool::<Target>(
                "get_history",
                "Read the latest 100 revisions and their authors for a board or item.",
            ),
        ];

        if self.allows("knowledge:write") {
            available.push(tool::<MoveBoards>(
                    "move_boards",
                    "Move boards and their contents atomically to destination_board_id or destination_workspace_id (Home). Preserves IDs, layouts, public links and history. References follow viewer permissions. Shared files are duplicated across workspaces. Moving files across workspaces needs assets:write. Use dry_run to validate.",
                ).with_annotations(ToolAnnotations::new().destructive(true)));

            available.extend([
                tool::<BatchUpdate>(
                    "bulk_update_items",
                    "Atomically patch up to 100 items in one workspace using update_item fields. Any conflict or invalid edit cancels the batch. Returns IDs and new versions.",
                ),
                tool::<CopyBoards>(
                    "copy_boards",
                    "Duplicate up to 100 board trees (1000 items total) into a board in this or another editable workspace. Copies current content, layouts, internal links and files with new IDs. Excludes history and shares. Files require assets:write. Hidden or restricted descendants, historical snapshots and cross-workspace references block copying.",
                ),
                tool::<DeleteUnused>(
                    "delete_unused_item",
                    "Permanently delete one unplaced, unreferenced frame, text, note, bookmark, image or file created and edited only by this connection. Files require assets:write. The last file reference also removes the bytes. Check get_item first.",
                )
                .with_annotations(ToolAnnotations::new().destructive(true)),
                tool::<CollectionChange>(
                    "edit_collection",
                    "Add or remove existing item IDs from a collection without copying them.",
                ),
                tool::<Create>(
                    "create_item",
                    "Place a new item on an infinite 2D canvas. See list_blocks for layouts, sizing, and connector rules. Omit coordinates to place beside existing items (or inside group_id), or pass any unbounded canvas x/y. Omit height for a content-aware estimate. Returns placement geometry and any layout_warnings.",
                ),
                tool::<crate::changes::McpChanges>(
                    "apply_changes",
                    "Atomically create, place, move, resize, remove, and connect cards on an infinite 2D board. Boards have unbounded space in all directions (negative and positive coordinates)—give sections generous breathing room and freely move, expand, or reorganize existing placements via place[] instead of crowding. Prefer small incremental batches (~10-15 items or one frame/section per call) so work stays fast and easy to retry. You can omit operation_id, place[].id, and connect[].id (server-generated) or use short local symbolic refs like \"$frame_ux\" / \"$card_1\" across create[], place[], connect[], and navigation rows; resolved UUIDs are returned in id_map. Target frames/items referenced by frame_id, item_id, or board_id must already exist or be created in the same batch (create frames first before navigation blocks). Edges connect placement IDs (left-to-right by default; cover/offset ports stay Right->Left). Removing placements keeps items. Returns version, operation_id, id_map (when $refs are used), and any layout_warnings.",
                ),
                tool::<mind_domain::ItemUpdate>(
                    "update_item",
                    "Patch item content at its current version. Omitted fields and rich formatting are preserved. Use fenced code (```lang) and unified diff (```diff or ```diff lang) blocks inline in content.text on cards or in markdown on documents.",
                ),
                tool::<ResolveNote>(
                    "set_note_resolved",
                    "Resolve or reopen one action note, including line notes. Use the card version and note ID from get_item. Preserves all other notes.",
                ),
                tool::<Restore>(
                    "restore_revision",
                    "Restore an earlier item or board revision as a new version, using the current version for conflict detection.",
                ),
            ]);
        }

        if self.allows("assets:write") {
            available.extend([
                tool::<CreateUpload>(
                    "create_asset_upload",
                    "PREFERRED for local images/files up to 64 MB: create a short-lived, single-use HTTP PUT upload URL so raw file bytes do not pass through the model. PUT the file to upload_url, then pass asset_id to create_item or apply_changes. Use kind file for inline audio and video.",
                ),
                tool::<Upload>(
                    "upload_asset",
                    "Upload a file up to 64 MB from a public HTTPS url, or as a last-resort base64 fallback for tiny payloads. For local images/files, ALWAYS prefer create_asset_upload so binary bytes stay out of model context. Use the resulting asset_id when creating an image or file.",
                ),
            ]);
        }

        available
    }

    pub(crate) async fn run(&self, name: &str, input: Value) -> Result<ToolOutput> {
        let actor = self.actor();
        let workspace = &self.connection.workspace_id;

        match name {
            "list_blocks" => Ok(ToolOutput::Json(
                crate::catalog::list(args(input)?),
            )),
            "render_board" => self
                .render_board(args(input)?)
                .await
                .map(ToolOutput::Rendered),
            "render_item" => self
                .render_item(args(input)?)
                .await
                .map(ToolOutput::Rendered),
            "delete_unused_item" => {
                let deletion: DeleteUnused = args(input)?;

                if !deletion.confirm {
                    return Err(Error::Invalid(
                        "Confirm permanent deletion",
                    ));
                }

                let blob = self
                    .app
                    .delete_unused_item(
                        &actor,
                        &deletion.id,
                        deletion.version,
                        deletion.asset_id.as_deref().unwrap_or_default(),
                    )
                    .await?;

                Ok(ToolOutput::Json(
                    json!({"deleted":deletion.id, "blob":blob}),
                ))
            }
            "get_collection" => {
                let Target { id } = args(input)?;
                let (items, picked) = self.app.collection(&actor, &id).await?;

                Ok(ToolOutput::Json(
                    json!({"items":items, "picked":picked}),
                ))
            }
            "edit_collection" => {
                let change: CollectionChange = args(input)?;

                self.app
                    .edit_collection(
                        &actor,
                        &change.id,
                        &change.add,
                        &change.remove,
                    )
                    .await?;

                Ok(ToolOutput::Json(
                    json!({"updated":change.id}),
                ))
            }
            "move_boards" => {
                let request: MoveBoards = args(input)?;
                let count = self
                    .app
                    .move_boards(
                        &actor,
                        &request.board_ids,
                        request.destination_workspace_id.as_deref(),
                        request.destination_board_id.as_deref(),
                        request.dry_run,
                    )
                    .await?;

                Ok(ToolOutput::Json(json!({
                    "board_ids": request.board_ids,
                    "destination_workspace_id": request.destination_workspace_id,
                    "destination_board_id": request.destination_board_id,
                    "item_count": count,
                    "dry_run": request.dry_run,
                })))
            }
            "list_workspaces" => {
                let _: Empty = args(input)?;

                Ok(ToolOutput::Json(json!({
                    "workspaces": self.workspaces().await?,
                    "default_workspace_id": workspace,
                    "scopes": self.connection.scopes,
                })))
            }
            "get_workspace" => {
                let request: WorkspaceTarget = args(input)?;
                let workspace = request
                    .workspace_id
                    .as_ref()
                    .unwrap_or(workspace);
                let space = self
                    .workspaces()
                    .await?
                    .into_iter()
                    .find(|space| &space.id == workspace)
                    .ok_or(Error::NotFound)?;

                Ok(ToolOutput::Json(json!({
                    "workspace":space,
                    "scopes":self.connection.scopes,
                    "home_url":format!("{}/b/{}", self.app.settings.origin,space.home),
                })))
            }
            "search" => {
                let request: WorkspaceSearch = args(input)?;
                let workspace = request
                    .workspace_id
                    .as_deref()
                    .unwrap_or(workspace);
                let search = request.search;
                let mut items = self
                    .app
                    .search(&actor, workspace, &search)
                    .await?;
                let more = items.len() > 100;
                items.truncate(100);

                for item in &mut items {
                    item.content.text = item.content.text.chars().take(250).collect();
                    item.content.properties.clear();
                }

                Ok(ToolOutput::Json(
                    json!({"items":items, "more":more}),
                ))
            }
            "get_board" => {
                let Target { id } = args(input)?;
                let board = self.app.get_board(&actor, &id).await?;
                let diagnostics = analyze_board(&board);
                let mut response = json!({
                    "board": board,
                    "url": format!("{}/b/{id}", self.app.settings.origin),
                });

                if !diagnostics.estimated_heights.is_empty() {
                    response["estimated_heights"] = json!(diagnostics.estimated_heights);
                }
                if !diagnostics.warnings.is_empty() {
                    response["layout_warnings"] = json!(diagnostics.warnings);
                }

                Ok(ToolOutput::Json(response))
            }
            "get_board_tree" => {
                let request: BoardTree = args(input)?;
                let mut entries = self
                    .app
                    .board_tree(
                        &actor,
                        &request.board_id,
                        request.include_items,
                        request.offset,
                    )
                    .await?;
                let next_offset =
                    (entries.len() > 500).then(|| request.offset.saturating_add(500));
                entries.truncate(500);

                Ok(ToolOutput::Json(
                    json!({"entries": entries, "next_offset": next_offset}),
                ))
            }
            "get_items" => {
                let request: BatchRead = args(input)?;

                if !(1..=50).contains(&request.ids.len()) {
                    return Err(Error::Invalid(
                        "Choose 1 to 50 items",
                    ));
                }

                let mut items = Vec::with_capacity(request.ids.len());

                for id in request.ids {
                    let (item, backlinks) = self.app.inspect(&actor, &id).await?;
                    items.push(item_result(item, backlinks)?);
                }

                Ok(ToolOutput::Json(
                    json!({"items":items}),
                ))
            }
            "copy_boards" => {
                let request: CopyBoards = args(input)?;
                let ids = self
                    .app
                    .copy_boards(
                        &actor,
                        &request.board_ids,
                        &request.destination_board_id,
                    )
                    .await?;

                Ok(ToolOutput::Json(
                    json!({"id_map":ids, "item_count":ids.len()}),
                ))
            }
            "bulk_update_items" => {
                let request: BatchUpdate = args(input)?;
                let items = self
                    .app
                    .patch_many(&actor, request.updates)
                    .await?;
                let updated: Vec<_> = items
                    .iter()
                    .map(|item| json!({"id":item.id,"version":item.version}))
                    .collect();

                Ok(ToolOutput::Json(
                    json!({"items":updated}),
                ))
            }
            "get_item" => {
                let Target { id } = args(input)?;
                let (item, backlinks) = self.app.inspect(&actor, &id).await?;

                item_result(item, backlinks).map(ToolOutput::Json)
            }
            "get_history" => {
                let Target { id } = args(input)?;

                Ok(ToolOutput::Json(
                    json!({"revisions":self.app.history(&actor, &id).await?}),
                ))
            }
            "create_item" => self
                .create(args(input)?)
                .await
                .map(ToolOutput::Json),
            "apply_changes" => {
                let raw: crate::changes::McpChanges = args(input)?;
                let resolved = crate::changes::resolve(raw)?;
                let board_id = resolved.changes.board_id.clone();
                let operation_id = resolved.changes.operation_id.clone();
                let version = self.app.apply(&actor, resolved.changes).await?;
                let board = self.app.get_board(&actor, &board_id).await?;
                let diagnostics = analyze_board(&board);
                let mut response = json!({
                    "version": version,
                    "operation_id": operation_id,
                });

                if !resolved.id_map.is_empty() {
                    response["id_map"] = json!(resolved.id_map);
                }
                if !diagnostics.estimated_heights.is_empty() {
                    response["estimated_heights"] = json!(diagnostics.estimated_heights);
                }
                if !diagnostics.warnings.is_empty() {
                    response["layout_warnings"] = json!(diagnostics.warnings);
                }

                Ok(ToolOutput::Json(response))
            }
            "update_item" => {
                let update: mind_domain::ItemUpdate = args(input)?;
                let item = self
                    .app
                    .patch(
                        &actor,
                        &update.id,
                        update.version,
                        update.content,
                        update.markdown.as_deref(),
                    )
                    .await?;

                Ok(ToolOutput::Json(
                    json!({"item":item}),
                ))
            }
            "set_note_resolved" => {
                let edit: ResolveNote = args(input)?;
                let (item, _) = self.app.inspect(&actor, &edit.id).await?;
                let mut notes = item.content.notes;
                let note = notes
                    .iter_mut()
                    .find(|note| note.id == edit.note_id && note.kind == "action")
                    .ok_or(Error::Invalid(
                        "Choose an existing action note",
                    ))?;

                note.resolved = edit.resolved;

                let saved = self
                    .app
                    .patch(
                        &actor,
                        &edit.id,
                        edit.version,
                        ContentPatch {
                            notes: Some(notes),
                            ..Default::default()
                        },
                        None,
                    )
                    .await?;

                Ok(ToolOutput::Json(json!({
                    "id": saved.id,
                    "version": saved.version,
                    "note_id": edit.note_id,
                    "resolved": edit.resolved,
                    "open_actions": saved.open_actions,
                })))
            }
            "restore_revision" => {
                let restore: Restore = args(input)?;

                self.app
                    .restore(
                        &actor,
                        &restore.id,
                        &restore.revision_id,
                        restore.version,
                    )
                    .await?;

                Ok(ToolOutput::Json(
                    json!({"restored":restore.id}),
                ))
            }
            "create_asset_upload" => {
                let request: CreateUpload = args(input)?;
                let workspace = request
                    .workspace_id
                    .as_deref()
                    .unwrap_or(workspace);
                let upload = self
                    .app
                    .create_asset_upload(
                        &actor,
                        workspace,
                        &request.name,
                        request.size_bytes,
                    )
                    .await?;

                Ok(ToolOutput::Json(json!({
                    "asset_id": upload.asset_id,
                    "upload_url": format!("{}/mcp/uploads/{}", self.app.settings.origin, upload.token),
                    "method": "PUT",
                    "headers": {},
                    "max_bytes": mind_application::MAX_UPLOAD,
                    "expires_at": upload.expires_at,
                    "uri": format!("mind://asset/{}", upload.asset_id),
                })))
            }
            "upload_asset" => {
                let upload: Upload = args(input)?;
                let workspace = upload
                    .workspace_id
                    .as_deref()
                    .unwrap_or(workspace);
                let name = mind_domain::label(&upload.name)?;
                let data = match (upload.url, upload.base64) {
                    (Some(url), None) => {
                        self.app
                            .authorize_upload(&actor, workspace)
                            .await?;
                        crate::fetch::fetch_public_url(
                            &url,
                            mind_application::MAX_UPLOAD,
                        )
                        .await?
                    }
                    (None, Some(encoded)) => STANDARD
                        .decode(encoded)
                        .map_err(|_| Error::Invalid("Invalid base64"))?
                        .into(),
                    _ => {
                        return Err(Error::Invalid(
                            "Supply either url or base64",
                        ));
                    }
                };
                let asset = self
                    .app
                    .upload(&actor, workspace, &name, data)
                    .await?;

                Ok(ToolOutput::Json(
                    json!({"asset_id":asset.id, "media_type":asset.media_type, "uri":format!("mind://asset/{}",asset.id)}),
                ))
            }
            _ => Err(Error::Forbidden),
        }
    }

    async fn create(&self, value: Create) -> Result<Value> {
        let operation_id = value.operation_id.unwrap_or_else(id);
        let operation = uuid::Uuid::try_parse(&operation_id)
            .map_err(|_| Error::Invalid("Expected a UUID for operation_id"))?;
        let namespace = uuid::Uuid::new_v5(
            &operation,
            value.board_id.as_bytes(),
        );
        let item_id = uuid::Uuid::new_v5(&namespace, b"item").to_string();
        let placement_id = uuid::Uuid::new_v5(&namespace, b"placement").to_string();

        let board = self
            .app
            .get_board(&self.actor(), &value.board_id)
            .await?;
        let x = board
            .layout
            .placements
            .values()
            .map(|p| p.x + p.width + 48.0)
            .reduce(f64::max)
            .unwrap_or(0.0);
        let y = board
            .layout
            .placements
            .values()
            .map(|p| p.y)
            .reduce(f64::min)
            .unwrap_or(0.0);
        let item = NewItem {
            id: item_id.clone(),
            kind: value.kind,
            content: value.content,
            master: value.master,
            markdown: value.markdown,
            asset_id: value.asset_id.unwrap_or_default(),
            collection_item_ids: value.collection_item_ids,
        };

        if value.x.is_some() != value.y.is_some() {
            return Err(Error::Invalid(
                "Supply both coordinates or neither",
            ));
        }

        let media = if item.kind == "file"
            && !item.asset_id.is_empty()
            && (value.width.is_none() || value.height.is_none())
        {
            let asset = self
                .app
                .asset(&self.actor(), &item.asset_id)
                .await?;

            match asset.media_type.split_once('/') {
                Some(("video", _)) => Some((
                    480.0,
                    value.width.unwrap_or(480.0) * 9.0 / 16.0 + 40.0,
                )),
                Some(("audio", _)) => Some((340.0, 108.0)),
                _ => None,
            }
        } else {
            None
        };
        let width = value
            .width
            .or(media.map(|size| size.0))
            .unwrap_or_else(|| default_width(&item.kind, &item.content));
        let height = value
            .height
            .or(media.map(|size| size.1))
            .unwrap_or_else(|| {
                estimate_height(
                    &item.kind,
                    &item.content,
                    item.master.is_some(),
                    width,
                    value.auto_height,
                )
                .ceil()
            });
        let group = value
            .group_id
            .as_ref()
            .and_then(|id| board.layout.placements.get(id));
        let group_item = group.and_then(|place| {
            board
                .items
                .iter()
                .find(|entry| entry.id == place.item_id)
        });
        let tab_id = value.tab_id.unwrap_or_default();
        let (x, y) = if let Some(panel) = group.filter(|place| !place.tabs.is_empty()) {
            let below = board
                .layout
                .placements
                .values()
                .filter(|place| place.group_id == panel.id && place.tab_id == tab_id)
                .map(|place| {
                    let h = board
                        .items
                        .iter()
                        .find(|entry| entry.id == place.item_id)
                        .map(|entry| effective_rect(place, entry).height)
                        .unwrap_or(place.height);
                    place.y + h + 16.
                })
                .fold(panel.y + 64., f64::max);

            (panel.x + 16., below)
        } else if let Some(frame) = group.filter(|_| {
            group_item.is_some_and(|entry| {
                matches!(
                    entry.kind.as_str(),
                    "frame" | "column"
                )
            })
        }) {
            let below = board
                .layout
                .placements
                .values()
                .filter(|place| place.group_id == frame.id)
                .map(|place| {
                    let h = board
                        .items
                        .iter()
                        .find(|entry| entry.id == place.item_id)
                        .map(|entry| effective_rect(place, entry).height)
                        .unwrap_or(place.height);
                    place.y + h + 16.
                })
                .fold(frame.y + 56., f64::max);

            (frame.x + 20., below)
        } else {
            (x, y)
        };
        let backdrop = matches!(
            item.kind.as_str(),
            "tab_view" | "column" | "frame"
        );
        let place = Placement {
            id: placement_id.clone(),
            item_id: item.id.clone(),
            x: value.x.unwrap_or(x),
            y: value.y.unwrap_or(y),
            width,
            height,
            auto_height: value.auto_height,
            group_id: value.group_id.unwrap_or_default(),
            tabs: value.tabs,
            tab_id,
            layer: if backdrop { -1 } else { 0 },
        };
        let board_id = value.board_id.clone();
        let change = Changes {
            operation_id,
            board_id: value.board_id,
            create: vec![item],
            place: vec![place],
            ..Default::default()
        };
        let version = self.app.apply(&self.actor(), change).await?;
        let updated = self
            .app
            .get_board(&self.actor(), &board_id)
            .await?;
        let diagnostics = analyze_board(&updated);

        let mut response = json!({
            "item_id": item_id,
            "placement_id": placement_id,
            "version": version,
        });

        if let Some(saved_place) = updated.layout.placements.get(&placement_id)
            && let Some(saved_item) = updated
                .items
                .iter()
                .find(|entry| entry.id == saved_place.item_id)
        {
            response["placement"] = json!({
                "x": saved_place.x,
                "y": saved_place.y,
                "width": saved_place.width,
                "height": saved_place.height,
                "estimated_height": estimated_item_height(saved_place, saved_item),
            });
        }

        let warnings: Vec<_> = diagnostics
            .warnings
            .into_iter()
            .filter(|warning| {
                warning
                    .placements
                    .iter()
                    .any(|id| id == &placement_id)
            })
            .collect();
        if !warnings.is_empty() {
            response["layout_warnings"] = json!(warnings);
        }

        Ok(response)
    }
}
