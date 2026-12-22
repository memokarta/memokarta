use base64::{Engine, engine::general_purpose::STANDARD};
use mind_domain::{
    Changes, Content, Error, NewItem, Placement, Result, Rule, Search, Transition, id,
};
use rmcp::{
    model::{JsonObject, Tool},
    schemars::{self, JsonSchema},
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::Mind;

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
    /// board, note, document, bookmark, image, file, checklist, record, text, frame, column, collection, or shape.
    kind: String,
    content: Content,
    asset_id: Option<String>,
    /// Existing items to include when creating a collection.
    #[serde(default)]
    collection_item_ids: Vec<String>,
    /// Both coordinates are needed to opt out of automatic placement.
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Update {
    id: String,
    version: u32,
    content: Content,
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
struct Upload {
    name: String,
    base64: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Resolve {
    id: String,
    result: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Automation {
    board_id: String,
    kind: String,
    group_id: Option<String>,
    instruction: String,
    /// Use mine for your own edits or workspace for visible human edits.
    trigger_source: String,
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

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Remove {
    board_id: String,
    rule_id: String,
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

impl Mind {
    pub(crate) fn tools(&self) -> Vec<Tool> {
        let mut available = vec![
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
                "Read a board by ID, including its cards, placement geometry, links and ancestors.",
            ),
            tool::<Target>(
                "get_item",
                "Read one item with its source, properties, current version and backlinks.",
            ),
            tool::<Target>(
                "get_history",
                "Read the latest 100 revisions and their authors for a board or item.",
            ),
        ];

        if self.allows("knowledge:write") {
            available.extend([
                tool::<CollectionChange>("edit_collection", "Add or remove existing item IDs from a collection without copying them."),
                tool::<Create>("create_item", "Place a new item on a board. Use kind board for nested boards. Omit coordinates to place beside existing items."),
                tool::<Changes>("apply_changes", "Atomically place, move, remove and connect cards. Supply board_id, a stable operation_id UUID and UUIDs for new items, placements and edges. Edges connect placement IDs. Removing placements keeps items."),
                tool::<Update>("update_item", "Replace item content using its latest version. Preserve unchanged fields. Changing document text replaces its formatting."),
                tool::<Restore>("restore_revision", "Restore an earlier item or board revision as a new version, using the current version for conflict detection."),
            ]);
        }

        if self.allows("assets:write") {
            available.push(tool::<Upload>("upload_asset", "Upload up to 16 MB of base64 file data. Use the resulting asset_id when creating an image or file."));
        }

        if self.allows("requests:manage") {
            available.extend([
                tool::<Target>("list_requests", "List work for this connection on the board identified by id. Use selection.placements with get_board."),
                tool::<Target>("claim_request", "Claim a pending request by request ID before working on it."),
                tool::<Resolve>("resolve_request", "Finish your claimed request with a short result and links to the work."),
            ]);
        }

        if self.allows("automations:manage") {
            available.extend([
                tool::<Target>("list_rules", "List your rules on the board identified by id."),
                tool::<Automation>("create_rule", "Watch human additions of an item type or moves into a selected column. Requires requests:manage."),
                tool::<Remove>("disable_rule", "Stop a rule that was assigned to this connection."),
            ]);
        }

        available
    }

    pub(crate) async fn run(&self, name: &str, input: Value) -> Result<Value> {
        let actor = self.actor();
        let workspace = &self.agent.workspace_id;

        match name {
            "get_collection" => {
                let Target { id } = args(input)?;
                let (items, picked) = self.app.collection(&actor, &id).await?;

                Ok(json!({"items":items, "picked":picked}))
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

                Ok(json!({"updated":change.id}))
            }
            "get_workspace" => {
                let _: Empty = args(input)?;
                let space = self
                    .app
                    .workspaces(&self.agent.user)
                    .await?
                    .into_iter()
                    .find(|space| &space.id == workspace)
                    .ok_or(Error::NotFound)?;

                Ok(json!({
                    "workspace":space,
                    "scopes":self.agent.scopes,
                    "home_url":format!("{}/b/{}", self.app.settings.origin,space.home),
                }))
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

                Ok(json!({"items":items, "more":more}))
            }
            "get_board" => {
                let Target { id } = args(input)?;
                let board = self.app.get_board(&actor, &id).await?;

                Ok(
                    json!({"board":board, "url":format!("{}/b/{id}", self.app.settings.origin)}),
                )
            }
            "get_item" => {
                let Target { id } = args(input)?;
                let (item, backlinks) = self.app.inspect(&actor, &id).await?;

                Ok(json!({"item": item, "backlinks": backlinks}))
            }
            "get_history" => {
                let Target { id } = args(input)?;

                Ok(json!({"revisions":self.app.history(&actor, &id).await?}))
            }
            "create_item" => self.create(args(input)?).await,
            "apply_changes" => {
                let changes: Changes = args(input)?;
                let version = self.app.apply(&actor, changes).await?;

                Ok(json!({"version":version}))
            }
            "update_item" => {
                let update: Update = args(input)?;
                let item = self
                    .app
                    .update(
                        &actor,
                        &update.id,
                        update.version,
                        update.content,
                    )
                    .await?;

                Ok(json!({"item":item}))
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

                Ok(json!({"restored":restore.id}))
            }
            "upload_asset" => {
                let upload: Upload = args(input)?;
                let data = STANDARD
                    .decode(upload.base64)
                    .map_err(|_| Error::Invalid("Invalid base64"))?;
                let asset = self
                    .app
                    .upload(
                        &actor,
                        workspace,
                        &upload.name,
                        data.into(),
                    )
                    .await?;

                Ok(
                    json!({"asset_id":asset.id, "media_type":asset.media_type, "uri":format!("mind://asset/{}",asset.id)}),
                )
            }
            "list_requests" => {
                let Target { id } = args(input)?;

                Ok(json!({"requests": self.app.list_work(&actor, &id).await?}))
            }
            "claim_request" => {
                let Target { id } = args(input)?;
                let work = self
                    .app
                    .transition(&actor, &id, Transition::Claim)
                    .await?;

                Ok(json!({"request":work}))
            }
            "resolve_request" => {
                let Resolve { id, result } = args(input)?;
                let work = self
                    .app
                    .transition(
                        &actor,
                        &id,
                        Transition::Resolve(result),
                    )
                    .await?;

                Ok(json!({"request":work}))
            }
            "list_rules" => {
                let Target { id } = args(input)?;

                Ok(json!({"rules":self.app.rules(&actor,&id).await?}))
            }
            "create_rule" => {
                let input: Automation = args(input)?;
                let rule = Rule {
                    id: String::new(),
                    kind: input.kind,
                    agent_id: self.agent.id.clone(),
                    group_id: input.group_id.unwrap_or_default(),
                    trigger_source: input.trigger_source,
                    instruction: input.instruction,
                };

                self.app
                    .set_rule(
                        &actor,
                        &input.board_id,
                        rule,
                        false,
                    )
                    .await?;

                Ok(json!({"rules":self.app.rules(&actor,&input.board_id).await?}))
            }
            "disable_rule" => {
                let input: Remove = args(input)?;
                let rule = Rule {
                    id: input.rule_id,
                    agent_id: self.agent.id.clone(),
                    kind: String::new(),
                    group_id: String::new(),
                    instruction: String::new(),
                    trigger_source: String::new(),
                };

                self.app
                    .set_rule(
                        &actor,
                        &input.board_id,
                        rule,
                        true,
                    )
                    .await?;

                Ok(json!({"disabled":true}))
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
            asset_id: value.asset_id.unwrap_or_default(),
            collection_item_ids: value.collection_item_ids,
        };

        if value.x.is_some() != value.y.is_some() {
            return Err(Error::Invalid(
                "Supply both coordinates or neither",
            ));
        }

        let place = Placement {
            id: placement_id.clone(),
            item_id: item.id.clone(),
            x: value.x.unwrap_or(x),
            y: value.y.unwrap_or(y),
            width: value.width.unwrap_or(252.),
            height: value.height.unwrap_or(196.),
            group_id: String::new(),
            layer: 0,
        };
        let change = Changes {
            operation_id,
            board_id: value.board_id,
            create: vec![item],
            place: vec![place],
            ..Default::default()
        };
        let version = self.app.apply(&self.actor(), change).await?;

        Ok(json!({"item_id":item_id, "placement_id":placement_id, "version":version}))
    }
}
