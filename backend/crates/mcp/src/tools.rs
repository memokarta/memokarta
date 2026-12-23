use std::collections::HashMap;

use base64::{Engine, engine::general_purpose::STANDARD};
use mind_domain::{
    Changes, CollectionEntry, CollectionPreview, Content, ContentPatch, Error, Item,
    NewItem, Placement, Result, Search, id,
};
use rmcp::{
    model::{JsonObject, Tool, ToolAnnotations},
    schemars::{self, JsonSchema},
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::Mind;
use mind_render::{
    BoardRenderInput, EmbeddedImage, ItemRenderInput, MAX_EMBEDDED_IMAGE_BYTES,
    MAX_EMBEDDED_IMAGES, MAX_RENDER_DIM, MIN_RENDER_DIM, RenderOutput, Theme,
    analyze_board, default_width, effective_rect, estimate_height, estimated_item_height,
    is_supported_raster_mime, render_board, render_item,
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
struct Target {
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
    /// Document Markdown with headings, emphasis, lists, task lists, GFM tables, footnotes, code/diff fences, [web citations](https://example.org), [cards](mind://item/UUID), and ![images](mind://asset/UUID). Omit content.text.
    markdown: Option<String>,
    asset_id: Option<String>,
    /// Existing items to include when creating a collection.
    #[serde(default)]
    collection_item_ids: Vec<String>,
    /// Both coordinates are needed to opt out of automatic placement.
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
struct Update {
    id: String,
    version: u32,
    /// Only supplied fields change. Arrays and maps replace their previous values.
    #[serde(default)]
    content: ContentPatch,
    /// Explicitly replace the document body with formatted Markdown (tables, task lists, footnotes, code/diff fences, [card](mind://item/UUID), ![image](mind://asset/UUID)). Omit content.text.
    markdown: Option<String>,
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
    /// File name shown in MemoKarta, 1 to 120 characters.
    name: String,
    /// Optional file size in bytes (1 to 16777216) for early validation.
    size_bytes: Option<u64>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Upload {
    /// File name shown in MemoKarta, 1 to 120 characters.
    name: String,
    /// Public HTTPS URL for MemoKarta to fetch directly (up to 16 MB). Supply either url or base64, not both.
    url: Option<String>,
    /// Fallback inline base64 data for small payloads when neither create_asset_upload nor url is available. Supply either url or base64, not both.
    base64: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct CollectionChange {
    id: String,
    #[serde(default)]
    add: Vec<String>,
    #[serde(default)]
    remove: Vec<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct RenderBoard {
    /// Board item UUID to render.
    board_id: String,
    /// Optional frame, column, or tab_view item UUID (or placement UUID) on this board to crop and focus onto.
    frame_id: Option<String>,
    /// Optional map of tab_view placement ID to active tab key. Unspecified tab views show their first tab.
    #[serde(default)]
    tab_selections: HashMap<String, String>,
    /// Optional output PNG width in pixels (240 to 2400, default 1280). Height scales to preserve aspect ratio.
    width: Option<u32>,
    /// Visual theme: "light" (default) or "dark".
    theme: Option<String>,
    /// Set true to overlay visual diagnostic markers (overlaps, frame overflows, clipping, backwards edges) onto the PNG. Leave false (default) for a clean, user-facing preview image.
    #[serde(default)]
    show_diagnostics: bool,
    /// Include layout_warnings and estimated_heights in the JSON metadata (default true). Set false for a clean preview response with only image and viewport metadata.
    #[serde(default = "default_true")]
    include_warnings: bool,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct RenderItem {
    /// Item UUID to render as a standalone card image.
    id: String,
    /// Optional board UUID to render using the item's placed width, height, and auto_height on that board.
    board_id: Option<String>,
    /// Optional placement UUID when the item is placed multiple times on board_id. Requires board_id.
    placement_id: Option<String>,
    /// Optional card width override in canvas pixels (24 to 2000).
    width: Option<f64>,
    /// Optional card height override in canvas pixels (24 to 2000).
    height: Option<f64>,
    /// Optional auto_height override for notes, records, and snapshots.
    auto_height: Option<bool>,
    /// Optional output PNG width in pixels (240 to 2400).
    output_width: Option<u32>,
    /// Visual theme: "light" (default) or "dark".
    theme: Option<String>,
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
    serde_json::from_value(input).map_err(|_| Error::Invalid("Invalid tool arguments"))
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
                "get_workspace",
                "Get the authorized workspace, home board, and current permissions.",
            ),
            tool::<Search>(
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
            available.extend([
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
                    "Place a new item. See list_blocks for layouts, sizing, and connector rules. Omit coordinates to place beside existing items (or inside group_id). Omit height for a content-aware estimate. Returns placement geometry and any layout_warnings.",
                ),
                tool::<Changes>(
                    "apply_changes",
                    "Atomically place, move, remove and connect cards. Supply board_id, a stable operation_id UUID and UUIDs for new items, placements and edges. Edges connect placement IDs (left-to-right by default; cover/offset ports stay Right->Left). Removing placements keeps items. Returns version and any layout_warnings.",
                ),
                tool::<Update>(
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
                    "Create a short-lived, single-use HTTP PUT upload URL for a local file up to 16 MB. Prefer this over base64 in upload_asset so file bytes do not pass through the model. PUT the raw file bytes to upload_url, then use asset_id with create_item.",
                ),
                tool::<Upload>(
                    "upload_asset",
                    "Upload a file up to 16 MB from a public HTTPS url or fallback base64. For local files, prefer create_asset_upload so binary bytes stay out of model context. Use the resulting asset_id when creating an image or file.",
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
            "get_workspace" => {
                let _: Empty = args(input)?;
                let space = self
                    .app
                    .workspaces(&self.connection.user)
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
                let search = args(input)?;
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
                let changes: Changes = args(input)?;
                let board_id = changes.board_id.clone();
                let version = self.app.apply(&actor, changes).await?;
                let board = self.app.get_board(&actor, &board_id).await?;
                let diagnostics = analyze_board(&board);
                let mut response = json!({"version": version});

                if !diagnostics.estimated_heights.is_empty() {
                    response["estimated_heights"] = json!(diagnostics.estimated_heights);
                }
                if !diagnostics.warnings.is_empty() {
                    response["layout_warnings"] = json!(diagnostics.warnings);
                }

                Ok(ToolOutput::Json(response))
            }
            "update_item" => {
                let update: Update = args(input)?;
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

    async fn load_embedded_image(
        &self,
        asset_id: &str,
        remaining_bytes: &mut usize,
    ) -> Option<EmbeddedImage> {
        if asset_id.is_empty() || *remaining_bytes == 0 {
            return None;
        }
        let Ok((asset, data)) = self.app.download(&self.actor(), asset_id).await else {
            return None;
        };
        if !is_supported_raster_mime(&asset.media_type) || data.len() > *remaining_bytes {
            return None;
        }
        *remaining_bytes -= data.len();
        Some(EmbeddedImage {
            media_type: asset.media_type,
            base64: STANDARD.encode(data),
        })
    }

    async fn render_board(&self, request: RenderBoard) -> Result<RenderOutput> {
        let theme = Theme::parse(request.theme.as_deref())?;
        if let Some(w) = request.width
            && !(MIN_RENDER_DIM..=MAX_RENDER_DIM).contains(&w)
        {
            return Err(Error::Invalid(
                "Use an image width between 240 and 2400 pixels",
            ));
        }

        let actor = self.actor();
        let (board, previews) = self
            .app
            .canvas(&actor, &request.board_id)
            .await?;

        if let Some(ref target_frame) = request.frame_id {
            let exists =
                board.layout.placements.values().any(|place| {
                    place.item_id == *target_frame || place.id == *target_frame
                });
            if !exists {
                return Err(Error::NotFound);
            }
        }

        let mut images = HashMap::new();
        let mut remaining_bytes = MAX_EMBEDDED_IMAGE_BYTES;
        for item in &board.items {
            if images.len() >= MAX_EMBEDDED_IMAGES {
                break;
            }
            if item.kind == "image"
                && !item.asset_id.is_empty()
                && !images.contains_key(&item.asset_id)
                && let Some(img) = self
                    .load_embedded_image(
                        &item.asset_id,
                        &mut remaining_bytes,
                    )
                    .await
            {
                images.insert(item.asset_id.clone(), img);
            }
        }

        let input = BoardRenderInput {
            board,
            previews,
            images,
            frame_id: request.frame_id,
            tab_selections: request.tab_selections,
            width: request.width,
            theme,
            show_diagnostics: request.show_diagnostics,
            include_warnings: request.include_warnings,
        };

        tokio::task::spawn_blocking(move || render_board(input))
            .await
            .map_err(Error::internal)?
    }

    async fn render_item(&self, request: RenderItem) -> Result<RenderOutput> {
        let theme = Theme::parse(request.theme.as_deref())?;
        if let Some(w) = request.output_width
            && !(MIN_RENDER_DIM..=MAX_RENDER_DIM).contains(&w)
        {
            return Err(Error::Invalid(
                "Use an image width between 240 and 2400 pixels",
            ));
        }
        for dim in [request.width, request.height]
            .into_iter()
            .flatten()
        {
            if !dim.is_finite() || !(24.0..=2000.0).contains(&dim) {
                return Err(Error::Invalid(
                    "Use card dimensions between 24 and 2000 pixels",
                ));
            }
        }
        if request.placement_id.is_some() && request.board_id.is_none() {
            return Err(Error::Invalid(
                "Supply board_id with placement_id",
            ));
        }

        let actor = self.actor();
        let (item, _) = self.app.inspect(&actor, &request.id).await?;
        let mut preview = None;
        let mut placement: Option<Placement> = None;

        if let Some(board_id) = request.board_id.as_deref() {
            let (board, mut previews) = self.app.canvas(&actor, board_id).await?;
            preview = previews.remove(&item.id);
            placement = if let Some(ref pid) = request.placement_id {
                let found = board
                    .layout
                    .placements
                    .get(pid)
                    .filter(|p| p.item_id == item.id)
                    .cloned()
                    .ok_or(Error::NotFound)?;
                Some(found)
            } else {
                board
                    .layout
                    .placements
                    .values()
                    .find(|p| p.item_id == item.id)
                    .cloned()
            };
        }

        if item.kind == "collection" && preview.is_none() {
            let (visible_items, _) = self.app.collection(&actor, &item.id).await?;
            let entries = visible_items
                .iter()
                .take(4)
                .map(|entry| CollectionEntry {
                    id: entry.id.clone(),
                    kind: entry.kind.clone(),
                    label: entry.content.title.clone(),
                    color: entry.content.color.clone(),
                })
                .collect();
            preview = Some(CollectionPreview {
                count: visible_items.len() as u32,
                entries,
            });
        }

        let mut remaining_bytes = MAX_EMBEDDED_IMAGE_BYTES;
        let image = if item.kind == "image" && !item.asset_id.is_empty() {
            self.load_embedded_image(
                &item.asset_id,
                &mut remaining_bytes,
            )
            .await
        } else {
            None
        };

        let width = request
            .width
            .or_else(|| placement.as_ref().map(|p| p.width));
        let height = request
            .height
            .or_else(|| placement.as_ref().map(|p| p.height));
        let auto_height = request
            .auto_height
            .or_else(|| placement.as_ref().map(|p| p.auto_height))
            .unwrap_or(false);

        let input = ItemRenderInput {
            item,
            preview,
            image,
            width,
            height,
            auto_height,
            output_width: request.output_width,
            theme,
        };

        tokio::task::spawn_blocking(move || render_item(input))
            .await
            .map_err(Error::internal)?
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

        let width = value
            .width
            .unwrap_or_else(|| default_width(&item.kind, &item.content));
        let height = value.height.unwrap_or_else(|| {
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
