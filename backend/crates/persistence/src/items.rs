use std::collections::{BTreeMap, BTreeSet};

use mind_domain::{
    Actor, CardMaster, CollectionEntry, CollectionPreview, Content, Error, Item, Layout,
    Result, Revision, decode_content_migrating_diff, id,
};
use sqlx::{Row, any::AnyRow};

use crate::{DbResult, Store, encode};

// The parent chain owns access. Additional canvas placements are references
// and never introduce another path around a restricted ancestor.
macro_rules! visible {
    ($select:expr) => {
        visible!("workspace_id = $1", $select)
    };
    ($scope:expr, $select:expr) => {
        concat!(
            "WITH RECURSIVE visible(id, space) AS (
                SELECT id, workspace_id FROM items WHERE ", $scope, " AND parent IS NULL
                UNION ALL
                SELECT child.id, parent.space FROM items child
                JOIN visible parent ON child.parent = parent.id
                WHERE child.workspace_id = parent.space AND (
                    child.visibility = 'workspace' OR child.author = $2
                    OR (child.visibility = 'restricted' AND EXISTS (
                        SELECT 1 FROM grants g WHERE g.item_id = child.id AND g.user_id = $2
                    ))
                )
             ) ",
            $select
        )
    };
}

// A stored reference can survive a move. Resolve it only through the user's
// current memberships and the connection's own workspace grant.
macro_rules! linked {
    ($select:expr) => {
        visible!(
            "workspace_id IN (
                SELECT m.workspace_id FROM members m WHERE
                ($1 = '' OR (m.role <> 'viewer' AND EXISTS (
                    SELECT 1 FROM agents a WHERE a.id = $1 AND a.user_id = m.user_id
                    AND (a.account_access = 1 OR a.workspace_id = m.workspace_id)
                ))) AND m.user_id = $2
            )",
            $select
        )
    };
}

macro_rules! visible_items {
    ($filter:literal) => {
        concat!(
            "SELECT i.*, a.media_type FROM items i JOIN visible v ON v.id = i.id
             LEFT JOIN assets a ON a.id = i.asset_id ",
            $filter
        )
    };
}

fn stored_content(row: &AnyRow) -> Result<(Content, bool)> {
    decode_content_migrating_diff(row.try_get("content").db()?)
}

fn item(row: &AnyRow) -> Result<Item> {
    let parent = row
        .try_get::<Option<String>, _>("parent")
        .db()?
        .unwrap_or_default();
    let version = row
        .try_get::<Option<i64>, _>("master_version")
        .db()?;

    let (content, _) = stored_content(row)?;

    Ok(Item {
        note_count: content.notes.len() as u32,
        open_actions: content.open_actions(),
        content,
        master: version.map(|value| CardMaster {
            id: parent.clone(),
            version: value as u32,
        }),
        id: row.try_get("id").db()?,
        workspace_id: row.try_get("workspace_id").db()?,
        parent,
        kind: row.try_get("kind").db()?,
        author: row.try_get("author").db()?,
        visibility: row.try_get("visibility").db()?,
        readers: Vec::new(),
        asset_type: row
            .try_get::<Option<String>, _>("media_type")
            .db()?
            .unwrap_or_default(),
        asset_id: row
            .try_get::<Option<String>, _>("asset_id")
            .db()?
            .unwrap_or_default(),
        version: row.try_get::<i64, _>("version").db()? as u32,
        epoch: row.try_get::<i64, _>("epoch").db()? as u32,
        updated_at: row.try_get("updated_at").db()?,
        references: Vec::new(),
        state: Vec::new(),
    })
}

// Keep notes off board, search, collection and backlink summaries.
fn summary(row: &AnyRow) -> Result<Item> {
    let mut entry = item(row)?;
    entry.content.notes.clear();

    Ok(entry)
}

fn searchable(content: &Content) -> String {
    let mut fields = vec![
        content.title.as_str(),
        content.text.as_str(),
        content.url.as_str(),
    ];

    fields.extend(content.tags.iter().map(String::as_str));

    for (key, value) in &content.properties {
        fields.extend([key.as_str(), value.as_str()]);
    }

    fields.extend(
        content
            .columns
            .iter()
            .map(|column| column.title.as_str()),
    );

    for row in content.all_rows() {
        fields.extend([row.label.as_str(), row.url.as_str()]);
    }

    for field in &content.fields {
        fields.extend([
            field.name.as_str(),
            field.value.as_str(),
            field.source_label.as_str(),
            field.source_url.as_str(),
        ]);
    }

    for note in &content.notes {
        fields.extend([
            note.text.as_str(),
            note.attribution.as_str(),
            note.source_label.as_str(),
            note.source_url.as_str(),
        ]);
    }

    fields.join(" ").to_lowercase()
}

impl Store {
    pub async fn workspace_of(&mut self, item_id: &str) -> Result<String> {
        sqlx::query_scalar("SELECT workspace_id FROM items WHERE id = $1")
            .bind(item_id)
            .fetch_one(&mut *self.tx)
            .await
            .db()
    }

    pub async fn visible_item(
        &mut self,
        workspace: &str,
        user: &str,
        item_id: &str,
    ) -> Result<Item> {
        let row = sqlx::query(visible!(visible_items!(
            "WHERE i.id = $3"
        )))
        .bind(workspace)
        .bind(user)
        .bind(item_id)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        let mut result = item(&row)?;

        if result.author == user && result.visibility == "restricted" {
            result.readers =
                sqlx::query_scalar("SELECT user_id FROM grants WHERE item_id = $1")
                    .bind(item_id)
                    .fetch_all(&mut *self.tx)
                    .await
                    .db()?;
        }

        Ok(result)
    }

    pub async fn load_state(&mut self, item: &mut Item) -> Result<()> {
        item.state = sqlx::query_scalar(
            "SELECT s.state FROM revision_state s JOIN revisions r ON r.id = s.revision_id
             WHERE r.item_id = $1 AND r.version = $2",
        )
        .bind(&item.id)
        .bind(i64::from(item.version))
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn find_visible_kinds(
        &mut self,
        workspace: &str,
        user: &str,
        ids: &BTreeSet<String>,
    ) -> Result<BTreeMap<String, String>> {
        if ids.is_empty() {
            return Ok(BTreeMap::new());
        }

        let query = if self.sqlite {
            visible!(
                "SELECT i.id, i.kind FROM items i JOIN visible v ON v.id = i.id
                 WHERE i.id IN (SELECT value FROM json_each($3))"
            )
        } else {
            visible!(
                "SELECT i.id, i.kind FROM items i JOIN visible v ON v.id = i.id
                 WHERE i.id IN (SELECT jsonb_array_elements_text($3::jsonb))"
            )
        };
        let kinds: BTreeMap<String, String> = sqlx::query_as(query)
            .bind(workspace)
            .bind(user)
            .bind(encode(ids)?)
            .fetch_all(&mut *self.tx)
            .await
            .db()?
            .into_iter()
            .collect();

        Ok(kinds)
    }

    pub async fn visible_kinds(
        &mut self,
        workspace: &str,
        user: &str,
        ids: &BTreeSet<String>,
    ) -> Result<BTreeMap<String, String>> {
        let kinds = self
            .find_visible_kinds(workspace, user, ids)
            .await?;

        if kinds.len() != ids.len() {
            return Err(Error::Forbidden);
        }

        Ok(kinds)
    }

    pub async fn visible_children(
        &mut self,
        board: &Item,
        actor: &Actor,
    ) -> Result<Vec<Item>> {
        sqlx::query(linked!(visible_items!(
            "WHERE i.id IN (SELECT item_id FROM placements WHERE board_id = $3)"
        )))
        .bind(actor.connection_id().unwrap_or_default())
        .bind(&actor.user().id)
        .bind(&board.id)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(summary)
        .collect()
    }

    pub async fn changed_resources(
        &mut self,
        workspace: &str,
        user: &str,
        item: &str,
    ) -> Result<Vec<String>> {
        sqlx::query_scalar(visible!(
            "SELECT id FROM visible WHERE id = $3 OR id IN (
                SELECT p.board_id FROM placements p JOIN visible v ON v.id = p.item_id
                WHERE p.item_id = $3
             )"
        ))
        .bind(workspace)
        .bind(user)
        .bind(item)
        .fetch_all(&mut *self.tx)
        .await
        .db()
    }

    pub async fn linked_kinds(
        &mut self,
        actor: &Actor,
        ids: &BTreeSet<String>,
    ) -> Result<BTreeMap<String, String>> {
        if ids.is_empty() {
            return Ok(BTreeMap::new());
        }

        let sql = if self.sqlite {
            linked!(
                "SELECT i.id, i.kind FROM items i JOIN visible v ON v.id = i.id
                 WHERE i.id IN (SELECT value FROM json_each($3))"
            )
        } else {
            linked!(
                "SELECT i.id, i.kind FROM items i JOIN visible v ON v.id = i.id
                 WHERE i.id IN (SELECT jsonb_array_elements_text($3::jsonb))"
            )
        };

        Ok(sqlx::query_as(sql)
            .bind(actor.connection_id().unwrap_or_default())
            .bind(&actor.user().id)
            .bind(encode(ids)?)
            .fetch_all(&mut *self.tx)
            .await
            .db()?
            .into_iter()
            .collect())
    }

    pub async fn index_item_links_at(
        &mut self,
        source: &Item,
        actor: &Actor,
        links: &BTreeSet<String>,
        prefix: &str,
    ) -> Result<()> {
        let current: BTreeSet<String> =
            sqlx::query_scalar("SELECT item_id FROM document_links WHERE document_id = $1")
                .bind(&source.id)
                .fetch_all(&mut *self.tx)
                .await
                .db()?
                .into_iter()
                .collect();

        let added: BTreeSet<String> = links.difference(&current).cloned().collect();
        let required = if source.kind == "document" {
            &added
        } else {
            links
        };

        let kinds = self.linked_kinds(actor, required).await?;

        if kinds.len() != required.len() {
            let missing = required
                .iter()
                .find(|id| !kinds.contains_key(*id))
                .expect("missing link id");
            return Err(Error::validation(
                describe_missing_link(source, prefix, missing),
            ));
        }

        if source.is_board() {
            for (key, supported) in [
                (
                    "sections_id",
                    &["list", "columns"][..],
                ),
                (
                    "legend_id",
                    &["record", "note", "derivative"][..],
                ),
                (
                    "start_frame_id",
                    &["frame"][..],
                ),
            ] {
                if let Some(id) = source.content.properties.get(key)
                    && let Some(kind) = kinds.get(id)
                    && !supported.contains(&kind.as_str())
                {
                    let path = mind_domain::format_path(
                        prefix,
                        &format!("content.properties.{key}"),
                    );
                    return Err(Error::validation(format!(
                        "{path}: expected kind in {supported:?}, got {kind:?} for {id:?}"
                    )));
                }
            }
        }

        if let Some(target) = source.content.destination(&source.kind)
            && source
                .content
                .properties
                .get("board_id")
                .is_some_and(|id| id == target)
            && let Some(kind) = kinds.get(target)
            && kind != "board"
        {
            let path = mind_domain::format_path(
                prefix,
                "content.properties.board_id",
            );
            return Err(Error::validation(format!(
                "{path}: expected a board item, got kind {kind:?} for {target:?}"
            )));
        }

        for (r, row) in source.content.rows.iter().enumerate() {
            check_row_target_kind(
                prefix,
                &format!("content.rows[{r}]"),
                row,
                &kinds,
            )?;
        }

        for (c, col) in source.content.columns.iter().enumerate() {
            for (r, row) in col.rows.iter().enumerate() {
                check_row_target_kind(
                    prefix,
                    &format!("content.columns[{c}].rows[{r}]"),
                    row,
                    &kinds,
                )?;
            }
        }

        for id in &added {
            if id == &source.id {
                let where_at = if prefix.is_empty() {
                    format!("item {id:?}")
                } else {
                    format!("{prefix} (item {id:?})")
                };
                return Err(Error::validation(format!(
                    "{where_at}: an item cannot reference itself"
                )));
            }

            sqlx::query(
                "INSERT INTO document_links (document_id, item_id) VALUES ($1, $2)",
            )
            .bind(&source.id)
            .bind(id)
            .execute(&mut *self.tx)
            .await
            .db()?;
        }

        for id in current.difference(links) {
            sqlx::query(
                "DELETE FROM document_links WHERE document_id = $1 AND item_id = $2",
            )
            .bind(&source.id)
            .bind(id)
            .execute(&mut *self.tx)
            .await
            .db()?;
        }

        Ok(())
    }

    pub async fn references(
        &mut self,
        document: &Item,
        actor: &Actor,
    ) -> Result<Vec<String>> {
        sqlx::query_scalar(linked!(
            "SELECT d.item_id FROM document_links d JOIN visible v ON d.item_id = v.id
             WHERE d.document_id = $3"
        ))
        .bind(actor.connection_id().unwrap_or_default())
        .bind(&actor.user().id)
        .bind(&document.id)
        .fetch_all(&mut *self.tx)
        .await
        .db()
    }

    pub async fn backlinks(&mut self, target: &Item, actor: &Actor) -> Result<Vec<Item>> {
        sqlx::query(linked!(visible_items!(
            "WHERE i.id IN (
                SELECT board_id FROM placements WHERE item_id = $3
                UNION SELECT id FROM items WHERE parent = $3 AND master_version IS NOT NULL
                UNION SELECT document_id FROM document_links WHERE item_id = $3
                UNION SELECT source_id FROM relations
                WHERE target_id = $3 AND board_id IN (SELECT id FROM visible)
             )"
        )))
        .bind(actor.connection_id().unwrap_or_default())
        .bind(&actor.user().id)
        .bind(&target.id)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(summary)
        .collect()
    }

    pub async fn search(
        &mut self,
        workspace: &str,
        user: &str,
        search: &mind_domain::Search,
    ) -> Result<Vec<Item>> {
        let tokens: Vec<_> = search
            .query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
            .take(20)
            .collect();

        let (sql, query) = if tokens.is_empty() {
            (
                visible!(visible_items!(
                    "WHERE ($3 = '' OR i.kind = $3) AND ($4 = '' OR i.id IN
                 (SELECT item_id FROM tags WHERE name = $4))
                 AND $5 = ''
                 ORDER BY i.updated_at DESC, i.id LIMIT 101 OFFSET $6"
                )),
                String::new(),
            )
        } else if self.sqlite {
            (
                visible!(visible_items!(
                    "WHERE ($3 = '' OR i.kind = $3) AND ($4 = '' OR i.id IN
                 (SELECT item_id FROM tags WHERE name = $4))
                 AND i.id IN (SELECT id FROM item_search WHERE item_search MATCH $5)
                 ORDER BY i.updated_at DESC, i.id LIMIT 101 OFFSET $6"
                )),
                tokens
                    .iter()
                    .map(|word| format!("\"{word}\"*"))
                    .collect::<Vec<_>>()
                    .join(" AND "),
            )
        } else {
            (
                visible!(visible_items!(
                    "WHERE ($3 = '' OR i.kind = $3) AND ($4 = '' OR i.id IN
                 (SELECT item_id FROM tags WHERE name = $4))
                 AND to_tsvector('simple', i.searchable) @@ to_tsquery('simple', $5)
                 ORDER BY i.updated_at DESC, i.id LIMIT 101 OFFSET $6"
                )),
                tokens
                    .iter()
                    .map(|word| format!("{word}:*"))
                    .collect::<Vec<_>>()
                    .join(" & "),
            )
        };

        sqlx::query(sql)
            .bind(workspace)
            .bind(user)
            .bind(&search.kind)
            .bind(search.tag.to_lowercase())
            .bind(query)
            .bind(i64::from(search.offset))
            .fetch_all(&mut *self.tx)
            .await
            .db()?
            .iter()
            .map(summary)
            .collect()
    }

    pub async fn insert_item(&mut self, item: &Item, actor: &Actor) -> Result<()> {
        sqlx::query(
            "INSERT INTO items
             (id, workspace_id, parent, kind, author, visibility, content, searchable,
              version, epoch, updated_at, asset_id, master_version)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
        )
        .bind(&item.id)
        .bind(&item.workspace_id)
        .bind(nonempty(&item.parent))
        .bind(&item.kind)
        .bind(&item.author)
        .bind(&item.visibility)
        .bind(encode(&item.content)?)
        .bind(searchable(&item.content))
        .bind(i64::from(item.version))
        .bind(i64::from(item.epoch))
        .bind(item.updated_at)
        .bind(nonempty(&item.asset_id))
        .bind(
            item.master
                .as_ref()
                .map(|master| i64::from(master.version)),
        )
        .execute(&mut *self.tx)
        .await
        .db()?;

        self.revise(item, actor, "create").await
    }

    // Called with the workspace write lock. Check every current reference,
    // including collections and sources that the caller cannot see.
    pub async fn delete_unused_item(
        &mut self,
        item: &Item,
        connection: &str,
    ) -> Result<()> {
        macro_rules! safe_delete {
            ($state:literal) => {
                concat!(
                    "DELETE FROM items WHERE id = $1 AND workspace_id = $2 AND version = $3
                    AND visibility = 'workspace'
                    AND EXISTS (SELECT 1 FROM revisions WHERE item_id = $1 AND agent_id = $4)
                    AND NOT EXISTS (SELECT 1 FROM revisions WHERE item_id = $1
                                    AND (agent_id IS NULL OR agent_id <> $4))
                    AND NOT EXISTS (SELECT 1 FROM placements WHERE item_id = $1)
                    AND NOT EXISTS (SELECT 1 FROM document_links WHERE item_id = $1)
                    AND NOT EXISTS (SELECT 1 FROM items WHERE parent = $1)
                    AND NOT EXISTS (SELECT 1 FROM items
                                    WHERE workspace_id = $2 AND id <> $1 AND content LIKE $5)
                    AND NOT EXISTS (
                       SELECT 1 FROM items c
                       JOIN revisions r ON r.item_id = c.id AND r.version = c.version
                       JOIN revision_state s ON s.revision_id = r.id
                       WHERE c.kind = 'collection'
                       AND (CASE WHEN c.kind = 'collection' THEN ", $state, " END LIKE $5
                           OR EXISTS (SELECT 1 FROM tags a JOIN tags b ON a.name = b.name
                                      WHERE c.workspace_id = $2 AND a.item_id = c.id AND b.item_id = $1))
                    )",
                )
            };
        }

        let sql = if self.sqlite {
            safe_delete!("CAST(s.state AS TEXT)")
        } else {
            safe_delete!("convert_from(s.state, 'UTF8')")
        };
        let result = sqlx::query(sql)
            .bind(&item.id)
            .bind(&item.workspace_id)
            .bind(i64::from(item.version))
            .bind(connection)
            .bind(format!("%{}%", item.id))
            .execute(&mut *self.tx)
            .await
            .db()?;

        if result.rows_affected() != 1 {
            return Err(Error::Conflict(
                "Only unused items created and edited exclusively by this connection can be deleted",
            ));
        }

        Ok(())
    }

    pub async fn update_item(
        &mut self,
        item: &Item,
        actor: &Actor,
        action: &str,
    ) -> Result<()> {
        let result = sqlx::query(
            "UPDATE items SET content = $1, searchable = $2, updated_at = $3,
             version = $4, epoch = $5 WHERE id = $6 AND version = $7",
        )
        .bind(encode(&item.content)?)
        .bind(searchable(&item.content))
        .bind(item.updated_at)
        .bind(i64::from(item.version))
        .bind(i64::from(item.epoch))
        .bind(&item.id)
        .bind(i64::from(item.version) - 1)
        .execute(&mut *self.tx)
        .await
        .db()?;

        if result.rows_affected() != 1 {
            return Err(Error::Conflict(
                "Another editor changed this item",
            ));
        }

        self.revise(item, actor, action).await
    }

    async fn revise(&mut self, item: &Item, actor: &Actor, action: &str) -> Result<()> {
        let revision = id();

        if action != "layout" && action != "text" {
            sqlx::query("DELETE FROM tags WHERE item_id = $1")
                .bind(&item.id)
                .execute(&mut *self.tx)
                .await
                .db()?;

            for tag in &item.content.tags {
                sqlx::query(
                    "INSERT INTO tags (item_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING",
                )
                .bind(&item.id)
                .bind(tag.to_lowercase())
                .execute(&mut *self.tx)
                .await
                .db()?;
            }
        }

        sqlx::query(
            "INSERT INTO revisions
             (id, item_id, version, user_id, agent_id, actor, action, content, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(&revision)
        .bind(&item.id)
        .bind(i64::from(item.version))
        .bind(&actor.user().id)
        .bind(actor.connection_id())
        .bind(actor.attribution())
        .bind(action)
        .bind(encode(&item.content)?)
        .bind(item.updated_at)
        .execute(&mut *self.tx)
        .await
        .db()?;

        sqlx::query("INSERT INTO revision_state (revision_id, state) VALUES ($1, $2)")
            .bind(revision)
            .bind(&item.state)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn history(&mut self, item_id: &str) -> Result<Vec<Revision>> {
        sqlx::query(
            "SELECT id, version, actor, action, content, created_at FROM revisions
             WHERE item_id = $1 ORDER BY version DESC LIMIT 100",
        )
        .bind(item_id)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(|row| {
            let (content, _) = stored_content(row)?;

            Ok(Revision {
                id: row.try_get("id").db()?,
                version: row.try_get::<i64, _>("version").db()? as u32,
                actor: row.try_get("actor").db()?,
                action: row.try_get("action").db()?,
                created_at: row.try_get("created_at").db()?,
                preview: format!(
                    "{} {}",
                    content.title, content.text
                )
                .trim()
                .chars()
                .take(180)
                .collect(),
            })
        })
        .collect()
    }

    pub async fn restore_state(
        &mut self,
        item: &mut Item,
        revision_id: &str,
    ) -> Result<bool> {
        let row = sqlx::query(
            "SELECT r.content, s.state FROM revisions r JOIN revision_state s
             ON s.revision_id = r.id WHERE r.item_id = $1 AND r.id = $2",
        )
        .bind(&item.id)
        .bind(revision_id)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        let (content, migrated) = stored_content(&row)?;
        item.content = content;
        item.state = row.try_get("state").db()?;

        Ok(migrated)
    }

    pub async fn legacy_diff_items(&mut self) -> Result<Vec<Item>> {
        let rows = sqlx::query(
            "SELECT i.*, a.media_type FROM items i
             LEFT JOIN assets a ON a.id = i.asset_id WHERE i.content LIKE $1",
        )
        .bind("%\"diff\"%")
        .fetch_all(&mut *self.tx)
        .await
        .db()?;
        let mut migrated = Vec::new();

        for row in &rows {
            let (_, changed) = stored_content(row)?;

            if changed {
                migrated.push(item(row)?);
            }
        }

        Ok(migrated)
    }

    pub async fn persist_migrated_diff(&mut self, item: &Item) -> Result<()> {
        let encoded = encode(&item.content)?;

        sqlx::query(
            "UPDATE items SET content = $1, searchable = $2, epoch = $3 WHERE id = $4",
        )
        .bind(&encoded)
        .bind(searchable(&item.content))
        .bind(i64::from(item.epoch))
        .bind(&item.id)
        .execute(&mut *self.tx)
        .await
        .db()?;

        let revision_id: Option<String> = sqlx::query_scalar(
            "SELECT id FROM revisions WHERE item_id = $1 AND version = $2",
        )
        .bind(&item.id)
        .bind(i64::from(item.version))
        .fetch_optional(&mut *self.tx)
        .await
        .db()?;

        if let Some(revision_id) = revision_id {
            sqlx::query("UPDATE revisions SET content = $1 WHERE id = $2")
                .bind(&encoded)
                .bind(&revision_id)
                .execute(&mut *self.tx)
                .await
                .db()?;

            if !item.state.is_empty() {
                sqlx::query("UPDATE revision_state SET state = $1 WHERE revision_id = $2")
                    .bind(&item.state)
                    .bind(&revision_id)
                    .execute(&mut *self.tx)
                    .await
                    .db()?;
            }
        }

        Ok(())
    }

    pub async fn set_access(&mut self, item: &Item) -> Result<()> {
        sqlx::query("UPDATE items SET visibility = $1 WHERE id = $2")
            .bind(&item.visibility)
            .bind(&item.id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query("DELETE FROM grants WHERE item_id = $1")
            .bind(&item.id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        for reader in &item.readers {
            sqlx::query("INSERT INTO grants (item_id, user_id) VALUES ($1, $2)")
                .bind(&item.id)
                .bind(reader)
                .execute(&mut *self.tx)
                .await
                .db()?;
        }

        if item.visibility != "workspace" {
            sqlx::query(
                "WITH RECURSIVE subtree(id) AS (
                    SELECT id FROM items WHERE id = $1
                    UNION ALL
                    SELECT i.id FROM items i JOIN subtree s ON i.parent = s.id
                 )
                 DELETE FROM shares WHERE item_id IN (SELECT id FROM subtree)",
            )
            .bind(&item.id)
            .execute(&mut *self.tx)
            .await
            .db()?;
        }

        Ok(())
    }

    pub async fn operation(
        &mut self,
        board: &str,
        user: &str,
        key: &str,
    ) -> Result<Option<u32>> {
        sqlx::query_scalar::<_, i64>(
            "SELECT version FROM operations WHERE board_id = $1 AND user_id = $2 AND operation_id = $3",
        )
        .bind(board)
        .bind(user)
        .bind(key)
        .fetch_optional(&mut *self.tx)
        .await
        .db()
        .map(|item| item.map(|v| v as u32))
    }

    pub async fn record_operation(
        &mut self,
        item: &Item,
        user: &str,
        key: &str,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO operations (board_id, user_id, operation_id, version)
             VALUES ($1, $2, $3, $4)",
        )
        .bind(&item.id)
        .bind(user)
        .bind(key)
        .bind(i64::from(item.version))
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn index_layout(&mut self, board: &str, layout: &Layout) -> Result<()> {
        sqlx::query("DELETE FROM placements WHERE board_id = $1")
            .bind(board)
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query("DELETE FROM relations WHERE board_id = $1")
            .bind(board)
            .execute(&mut *self.tx)
            .await
            .db()?;

        if !layout.placements.is_empty() {
            let query = if self.sqlite {
                "INSERT INTO placements (board_id, id, item_id)
                 SELECT $1, key, value ->> 'item_id' FROM json_each($2)"
            } else {
                "INSERT INTO placements (board_id, id, item_id)
                 SELECT $1, key, value ->> 'item_id' FROM jsonb_each($2::jsonb)"
            };

            sqlx::query(query)
                .bind(board)
                .bind(encode(&layout.placements)?)
                .execute(&mut *self.tx)
                .await
                .db()?;
        }

        for edge in layout
            .connections
            .values()
            .filter(|edge| edge.semantic)
        {
            sqlx::query(
                "INSERT INTO relations (board_id, id, source_id, target_id, label)
                 VALUES ($1, $2, $3, $4, $5)",
            )
            .bind(board)
            .bind(&edge.id)
            .bind(&layout.placements[&edge.source].item_id)
            .bind(&layout.placements[&edge.target].item_id)
            .bind(&edge.label)
            .execute(&mut *self.tx)
            .await
            .db()?;
        }

        Ok(())
    }
}

pub(crate) fn nonempty(value: &str) -> Option<&str> {
    (!value.is_empty()).then_some(value)
}

impl Store {
    // Resolve all collections in one query. Filter access before counting
    // and ranking, then read content only for the four visible preview rows.
    pub async fn collection_previews(
        &mut self,
        board: &Item,
        actor: &Actor,
    ) -> Result<BTreeMap<String, CollectionPreview>> {
        macro_rules! previews {
            ($picks:literal) => {
                linked!(concat!(
                    ", collections AS (
                        SELECT i.id, i.workspace_id, s.state FROM items i
                        JOIN visible v ON v.id = i.id
                        JOIN revisions r ON r.item_id = i.id AND r.version = i.version
                        JOIN revision_state s ON s.revision_id = r.id
                        WHERE i.kind = 'collection'
                          AND i.id IN (SELECT item_id FROM placements WHERE board_id = $3)
                    ), candidates(collection_id, item_id) AS (
                        SELECT c.id, p.value FROM collections c CROSS JOIN ",
                    $picks,
                    " UNION
                        SELECT c.id, t.item_id FROM collections c
                        JOIN tags filter ON filter.item_id = c.id
                        JOIN tags t ON t.name = filter.name
                        JOIN items tagged ON tagged.id = t.item_id AND tagged.workspace_id = c.workspace_id
                    ), ranked AS (
                        SELECT m.collection_id, i.id,
                            COUNT(*) OVER (PARTITION BY m.collection_id) AS total,
                            ROW_NUMBER() OVER (
                                PARTITION BY m.collection_id ORDER BY i.updated_at DESC, i.id
                            ) AS position
                        FROM candidates m
                        JOIN visible v ON v.id = m.item_id
                        JOIN items i ON i.id = v.id
                        WHERE i.kind <> 'collection'
                    )
                    SELECT r.collection_id, r.total, i.id, i.kind, i.content
                    FROM ranked r JOIN items i ON i.id = r.id
                    WHERE r.position <= 4
                    ORDER BY r.collection_id, r.position"
                ))
            };
        }

        let sql = if self.sqlite {
            previews!("json_each(NULLIF(CAST(c.state AS TEXT), '')) p")
        } else {
            previews!(
                "jsonb_array_elements_text(NULLIF(convert_from(c.state, 'UTF8'), '')::jsonb) p"
            )
        };
        let rows = sqlx::query(sql)
            .bind(actor.connection_id().unwrap_or_default())
            .bind(&actor.user().id)
            .bind(&board.id)
            .fetch_all(&mut *self.tx)
            .await
            .db()?;
        let mut previews = BTreeMap::<String, CollectionPreview>::new();

        for row in rows {
            let id: String = row.try_get("collection_id").db()?;
            let preview = previews.entry(id).or_default();
            let (content, _) = stored_content(&row)?;
            let label = [&content.title, &content.text, &content.url]
                .into_iter()
                .map(|part| part.trim())
                .find(|part| !part.is_empty())
                .unwrap_or_default();

            preview.count = row.try_get::<i64, _>("total").db()? as u32;
            preview.entries.push(CollectionEntry {
                id: row.try_get("id").db()?,
                kind: row.try_get("kind").db()?,
                label: label
                    .lines()
                    .next()
                    .unwrap_or_default()
                    .chars()
                    .take(96)
                    .collect(),
                color: content.color,
            });
        }

        Ok(previews)
    }

    pub async fn collection_items(
        &mut self,
        collection: &Item,
        actor: &Actor,
        picked: &BTreeSet<String>,
    ) -> Result<Vec<Item>> {
        let sql = if self.sqlite {
            linked!(
                visible_items!("WHERE i.kind <> 'collection' AND (i.id IN (SELECT value FROM json_each($3))
                 OR (i.workspace_id = (SELECT workspace_id FROM items WHERE id = $4) AND i.id IN (SELECT item_id FROM tags WHERE name IN
                     (SELECT name FROM tags WHERE item_id = $4))))
                 ORDER BY i.updated_at DESC, i.id")
            )
        } else {
            linked!(
                visible_items!("WHERE i.kind <> 'collection' AND (i.id IN (SELECT jsonb_array_elements_text($3::jsonb))
                 OR (i.workspace_id = (SELECT workspace_id FROM items WHERE id = $4) AND i.id IN (SELECT item_id FROM tags WHERE name IN
                     (SELECT name FROM tags WHERE item_id = $4))))
                 ORDER BY i.updated_at DESC, i.id")
            )
        };

        sqlx::query(sql)
            .bind(actor.connection_id().unwrap_or_default())
            .bind(&actor.user().id)
            .bind(encode(picked)?)
            .bind(&collection.id)
            .fetch_all(&mut *self.tx)
            .await
            .db()?
            .iter()
            .map(summary)
            .collect()
    }
}

fn check_row_target_kind(
    prefix: &str,
    row_path: &str,
    row: &mind_domain::BlockRow,
    kinds: &BTreeMap<String, String>,
) -> Result<()> {
    if let Some(kind) = kinds.get(&row.board_id)
        && kind != "board"
    {
        let path = mind_domain::format_path(
            prefix,
            &format!("{row_path}.board_id"),
        );
        return Err(Error::validation(format!(
            "{path}: expected a board item, got kind {kind:?} for {:?}",
            row.board_id
        )));
    }

    if let Some(kind) = kinds.get(&row.frame_id)
        && kind != "frame"
    {
        let path = mind_domain::format_path(
            prefix,
            &format!("{row_path}.frame_id"),
        );
        return Err(Error::validation(format!(
            "{path}: expected a frame item, got kind {kind:?} for {:?}",
            row.frame_id
        )));
    }

    Ok(())
}

fn describe_missing_link(source: &Item, prefix: &str, missing_id: &str) -> String {
    let format_err = |field: &str, noun: &str| {
        let path = mind_domain::format_path(prefix, field);
        format!(
            "{path}: referenced {noun} {missing_id:?} was not found or is not accessible in this workspace (create target {noun}s before or in the same batch)"
        )
    };

    match source.kind.as_str() {
        "board" => {
            for (key, noun) in [
                ("sections_id", "item"),
                ("legend_id", "item"),
                ("start_frame_id", "frame"),
                ("mobile_focus_id", "item"),
            ] {
                if source
                    .content
                    .properties
                    .get(key)
                    .is_some_and(|id| id == missing_id)
                {
                    return format_err(
                        &format!("content.properties.{key}"),
                        noun,
                    );
                }
            }
        }
        "image" | "bookmark" => {
            for (key, noun) in [("board_id", "board"), ("item_id", "item")] {
                if source
                    .content
                    .properties
                    .get(key)
                    .is_some_and(|id| id == missing_id)
                {
                    return format_err(
                        &format!("content.properties.{key}"),
                        noun,
                    );
                }
            }
        }
        "tabs" | "list" => {
            for (r, row) in source.content.rows.iter().enumerate() {
                if let Some((field, id)) = row.target_field()
                    && id == missing_id
                {
                    let noun = match field {
                        "frame_id" => "frame",
                        "board_id" => "board",
                        _ => "item",
                    };
                    return format_err(
                        &format!("content.rows[{r}].{field}"),
                        noun,
                    );
                }
            }
        }
        "columns" => {
            for (c, col) in source.content.columns.iter().enumerate() {
                for (r, row) in col.rows.iter().enumerate() {
                    if let Some((field, id)) = row.target_field()
                        && id == missing_id
                    {
                        let noun = match field {
                            "frame_id" => "frame",
                            "board_id" => "board",
                            _ => "item",
                        };
                        return format_err(
                            &format!("content.columns[{c}].rows[{r}].{field}"),
                            noun,
                        );
                    }
                }
            }
        }
        _ => {}
    }

    let where_at = if prefix.is_empty() {
        format!("item {:?}", source.id)
    } else {
        prefix.to_owned()
    };
    format!(
        "{where_at}: referenced item {missing_id:?} was not found or is not accessible in this workspace (ensure target items exist or are created in the same batch)"
    )
}

impl Store {
    pub async fn board_tree(
        &mut self,
        board: &Item,
        user: &str,
        include_items: bool,
        offset: u32,
    ) -> Result<Vec<mind_domain::TreeEntry>> {
        sqlx::query(visible!(
            ", tree(id, depth) AS (
                SELECT id, CAST(0 AS BIGINT) FROM visible WHERE id = $3
                UNION ALL
                SELECT i.id, t.depth + 1 FROM items i JOIN tree t ON i.parent = t.id
                JOIN visible v ON v.id = i.id WHERE i.kind = 'board' OR $4 = 1
             )
             SELECT i.id, i.parent, i.kind, i.version, i.content, t.depth
             FROM tree t JOIN items i ON i.id = t.id
             ORDER BY t.depth, i.parent, i.id LIMIT 501 OFFSET $5"
        ))
        .bind(&board.workspace_id)
        .bind(user)
        .bind(&board.id)
        .bind(i64::from(include_items))
        .bind(i64::from(offset))
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(|row| {
            Ok(mind_domain::TreeEntry {
                id: row.try_get("id").db()?,
                parent: row
                    .try_get::<Option<String>, _>("parent")
                    .db()?
                    .unwrap_or_default(),
                title: stored_content(row)?.0.title,
                kind: row.try_get("kind").db()?,
                version: row.try_get::<i64, _>("version").db()? as u32,
                depth: row.try_get("depth").db()?,
            })
        })
        .collect()
    }

    pub async fn copy_tree(
        &mut self,
        workspace: &str,
        user: &str,
        root: &str,
        limit: usize,
    ) -> Result<Vec<Item>> {
        let rows = sqlx::query(visible!(
            ", tree(id, depth) AS (
                SELECT id, CAST(0 AS BIGINT) FROM visible WHERE id = $3
                UNION ALL
                SELECT i.id, t.depth + 1 FROM items i JOIN tree t ON i.parent = t.id
             )
             SELECT i.*, a.media_type, s.state, v.id AS readable FROM tree t JOIN items i ON i.id = t.id
             LEFT JOIN assets a ON a.id = i.asset_id
             LEFT JOIN visible v ON v.id = i.id
             JOIN revisions r ON r.item_id = i.id AND r.version = i.version
             JOIN revision_state s ON s.revision_id = r.id
             ORDER BY t.depth, i.id LIMIT $4"
        ))
        .bind(workspace)
        .bind(user)
        .bind(root)
        .bind(limit as i64 + 1)
        .fetch_all(&mut *self.tx)
        .await
        .db()?;

        if rows.len() > limit {
            return Err(Error::Invalid(
                "Copy up to 1000 items at a time",
            ));
        }

        let mut items = Vec::with_capacity(rows.len());

        for row in rows {
            if row
                .try_get::<Option<String>, _>("readable")
                .db()?
                .is_none()
            {
                return Err(Error::Forbidden);
            }

            let mut entry = item(&row)?;

            if entry.visibility == "restricted" {
                return Err(Error::Invalid(
                    "Cannot duplicate restricted items",
                ));
            }

            entry.state = row.try_get("state").db()?;
            items.push(entry);
        }

        if !items.first().is_some_and(Item::is_board) {
            return Err(Error::Invalid(
                "Choose accessible boards in one workspace",
            ));
        }

        Ok(items)
    }

    pub async fn has_public_ancestor(&mut self, id: &str) -> Result<bool> {
        let count: i64 = sqlx::query_scalar(
            "WITH RECURSIVE ancestors(id, parent) AS (
                SELECT id, parent FROM items WHERE id = $1
                UNION ALL SELECT i.id, i.parent FROM items i JOIN ancestors a ON i.id = a.parent
             ) SELECT COUNT(*) FROM shares WHERE nested = 1 AND item_id IN (SELECT id FROM ancestors)"
        )
        .bind(id)
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        Ok(count > 0)
    }
}

#[cfg(test)]
mod tests {
    use mind_domain::{Actor, Content, Item, Role, User, Workspace, id, now};
    use sqlx::Row;

    use crate::Database;

    #[tokio::test]
    async fn migrates_legacy_diff_rows_and_restores_legacy_revisions()
    -> mind_domain::Result<()> {
        let db = Database::connect("sqlite::memory:").await?;
        let user = User {
            id: id(),
            email: "mig@example.org".into(),
            name: "Migrator".into(),
            operator: false,
        };
        let workspace = Workspace {
            id: id(),
            home: id(),
            role: Role::Owner,
            name: "Space".into(),
            personal: true,
        };
        let actor = Actor::Human(user.clone());

        let mut store = db.begin().await?;
        store.create_user(&user).await?;
        store
            .create_workspace(&workspace, &user.id)
            .await?;

        let board = Item {
            note_count: 0,
            open_actions: 0,
            master: None,
            id: workspace.home.clone(),
            workspace_id: workspace.id.clone(),
            parent: String::new(),
            kind: "board".into(),
            content: Content {
                title: "Home".into(),
                ..Default::default()
            },
            author: user.id.clone(),
            asset_id: String::new(),
            asset_type: String::new(),
            visibility: "workspace".into(),
            readers: Vec::new(),
            version: 1,
            epoch: 1,
            updated_at: now(),
            references: Vec::new(),
            state: Vec::new(),
        };
        store.insert_item(&board, &actor).await?;

        let card_id = id();
        let card = Item {
            id: card_id.clone(),
            parent: board.id.clone(),
            kind: "record".into(),
            content: Content {
                title: "Card".into(),
                text: "Intro".into(),
                ..Default::default()
            },
            ..board.clone()
        };
        store.insert_item(&card, &actor).await?;

        let note_id = id();
        let legacy_json = serde_json::json!({
            "title": "Card",
            "text": "Intro",
            "url": "",
            "color": "",
            "tags": [],
            "properties": {},
            "diff": {
                "title": "Config",
                "language": "yaml",
                "before": "port: 3000",
                "after": "port: 8080",
                "before_label": "v1",
                "after_label": "v2",
                "badge": ""
            },
            "notes": [
                {
                    "id": note_id,
                    "kind": "action",
                    "text": "Verify port",
                    "anchor": { "target": "after", "line": 1, "quote": "port: 8080" }
                }
            ]
        })
        .to_string();

        sqlx::query("UPDATE items SET content = $1 WHERE id = $2")
            .bind(&legacy_json)
            .bind(&card_id)
            .execute(&mut *store.tx)
            .await
            .unwrap();
        sqlx::query("UPDATE revisions SET content = $1 WHERE item_id = $2")
            .bind(&legacy_json)
            .bind(&card_id)
            .execute(&mut *store.tx)
            .await
            .unwrap();

        let rev_id: String =
            sqlx::query_scalar("SELECT id FROM revisions WHERE item_id = $1")
                .bind(&card_id)
                .fetch_one(&mut *store.tx)
                .await
                .unwrap();

        let mut restored = card.clone();
        assert!(
            store
                .restore_state(&mut restored, &rev_id)
                .await?
        );
        assert!(
            restored
                .content
                .text
                .contains("```diff yaml\n-port: 3000\n+port: 8080\n```")
        );
        assert_eq!(
            restored.content.notes[0]
                .anchor
                .as_ref()
                .unwrap()
                .target,
            "text"
        );

        let mut legacy = store.legacy_diff_items().await?;
        assert_eq!(legacy.len(), 1);
        legacy[0].epoch += 1;
        store.persist_migrated_diff(&legacy[0]).await?;

        // Idempotent after persistence.
        assert!(store.legacy_diff_items().await?.is_empty());

        let stored_row = sqlx::query("SELECT content, epoch FROM items WHERE id = $1")
            .bind(&card_id)
            .fetch_one(&mut *store.tx)
            .await
            .unwrap();
        let stored_text: String = stored_row.try_get("content").unwrap();
        let stored_epoch: i64 = stored_row.try_get("epoch").unwrap();
        assert!(!stored_text.contains("\"diff\""));
        assert_eq!(stored_epoch, 2);

        store.commit().await?;
        Ok(())
    }
}
