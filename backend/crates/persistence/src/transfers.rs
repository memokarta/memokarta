use std::collections::{BTreeMap, BTreeSet};

use mind_domain::{Error, Result};
use sqlx::Row;

use crate::{DbResult, Store, encode};

pub struct Transfer {
    pub parents: BTreeMap<String, BTreeSet<String>>,
    pub incoming: u32,
    pub total: u32,
    pub bytes: i64,
    pub shared: Vec<String>,
}

impl Store {
    pub async fn board_sources(
        &mut self,
        roots: &BTreeSet<String>,
    ) -> Result<BTreeSet<String>> {
        let sql = if self.sqlite {
            "SELECT DISTINCT workspace_id FROM items WHERE id IN (SELECT value FROM json_each($1))"
        } else {
            "SELECT DISTINCT workspace_id FROM items WHERE id IN (SELECT jsonb_array_elements_text($1::jsonb))"
        };

        Ok(sqlx::query_scalar(sql)
            .bind(encode(roots)?)
            .fetch_all(&mut *self.tx)
            .await
            .db()?
            .into_iter()
            .collect())
    }

    pub async fn stage_boards(
        &mut self,
        roots: &BTreeSet<String>,
        sources: &BTreeSet<String>,
        destination: &mind_domain::Item,
        user: &str,
    ) -> Result<Transfer> {
        let select = if self.sqlite {
            "CREATE TEMP TABLE selected AS SELECT id FROM items WHERE kind = 'board' AND parent IS NOT NULL AND id IN (SELECT value FROM json_each($1))"
        } else {
            "CREATE TEMP TABLE selected AS SELECT id FROM items WHERE kind = 'board' AND parent IS NOT NULL AND id IN (SELECT jsonb_array_elements_text($1::jsonb))"
        };

        sqlx::query(select)
            .bind(encode(roots)?)
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query(
            "CREATE TEMP TABLE moving AS
             WITH RECURSIVE tree(id) AS (
                SELECT id FROM selected
                UNION SELECT i.id FROM items i JOIN tree t ON i.parent = t.id
             ) SELECT id FROM tree",
        )
        .execute(&mut *self.tx)
        .await
        .db()?;

        sqlx::query("CREATE UNIQUE INDEX moving_ids ON moving(id)")
            .execute(&mut *self.tx)
            .await
            .db()?;

        let rows = sqlx::query(
            "SELECT i.id, i.workspace_id, i.parent, s.id AS selected_id
             FROM items i JOIN moving m ON m.id = i.id LEFT JOIN selected s ON s.id = i.id",
        )
        .fetch_all(&mut *self.tx)
        .await
        .db()?;
        let mut groups = BTreeMap::<String, BTreeSet<String>>::new();
        let mut parents = BTreeMap::<String, BTreeSet<String>>::new();
        let mut incoming = 0;
        let mut selected = 0;

        for row in &rows {
            let id: String = row.try_get("id").db()?;
            let space: String = row.try_get("workspace_id").db()?;

            if !sources.contains(&space) {
                return Err(Error::Conflict(
                    "Workspace changed during move",
                ));
            }

            if id == destination.id {
                return Err(Error::Invalid(
                    "Cannot move a board into its own tree",
                ));
            }

            if space != destination.workspace_id {
                incoming += 1;
            }

            if row
                .try_get::<Option<String>, _>("selected_id")
                .db()?
                .is_some()
            {
                let parent: String = row.try_get("parent").db()?;
                parents
                    .entry(parent)
                    .or_default()
                    .insert(id.clone());
                selected += 1;
            }

            groups.entry(space).or_default().insert(id);
        }

        if selected != roots.len() {
            return Err(Error::Invalid(
                "Select existing boards other than workspace homes",
            ));
        }

        for (space, ids) in &groups {
            self.visible_kinds(space, user, ids).await?;
            parents.retain(|parent, _| !ids.contains(parent));
        }

        // A selected ancestor already carries any selected descendants.
        sqlx::query("DELETE FROM selected WHERE id IN (SELECT id FROM items WHERE parent IN (SELECT id FROM moving))")
            .execute(&mut *self.tx)
            .await
            .db()?;

        self.preserve_inherited_access(destination)
            .await?;

        if !self.shareable(&destination.id).await? {
            let count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM shares WHERE item_id IN (SELECT id FROM moving)",
            )
            .fetch_one(&mut *self.tx)
            .await
            .db()?;

            if count > 0 {
                return Err(Error::Invalid(
                    "This destination would disable existing public links",
                ));
            }
        }

        let blocked: Option<String> = sqlx::query_scalar(
            "SELECT 'A restricted reader is not a member of the destination' FROM grants g
             WHERE g.item_id IN (SELECT id FROM moving)
                AND NOT EXISTS (SELECT 1 FROM members m WHERE m.workspace_id = $1 AND m.user_id = g.user_id)
             UNION ALL SELECT 'A public link issuer cannot share in the destination' FROM shares s
             WHERE s.item_id IN (SELECT id FROM moving)
                AND NOT EXISTS (SELECT 1 FROM members m WHERE m.workspace_id = $1 AND m.user_id = s.issued_by AND m.role <> 'viewer')
             LIMIT 1"
        )
        .bind(&destination.workspace_id)
        .fetch_optional(&mut *self.tx)
        .await
        .db()?;

        if let Some(reason) = blocked {
            return Err(Error::validation(reason));
        }

        sqlx::query(
            "CREATE TEMP TABLE moving_assets AS SELECT id FROM assets WHERE workspace_id <> $1 AND id IN (
             SELECT asset_id FROM items WHERE id IN (SELECT id FROM moving) AND asset_id IS NOT NULL
             UNION SELECT asset_id FROM document_assets WHERE document_id IN (SELECT id FROM moving))"
        )
        .bind(&destination.workspace_id)
        .execute(&mut *self.tx)
        .await
        .db()?;

        let shared = sqlx::query_scalar(
            "SELECT asset_id FROM items WHERE asset_id IN (SELECT id FROM moving_assets)
                AND id NOT IN (SELECT id FROM moving)
             UNION SELECT asset_id FROM document_assets WHERE asset_id IN (SELECT id FROM moving_assets)
                AND document_id NOT IN (SELECT id FROM moving)"
        )
        .fetch_all(&mut *self.tx)
        .await
        .db()?;
        let bytes = sqlx::query_scalar(
            "SELECT CAST(COALESCE(SUM(size_bytes), 0) AS BIGINT) FROM assets WHERE id IN (SELECT id FROM moving_assets)"
        )
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        Ok(Transfer {
            parents,
            incoming,
            total: rows.len() as u32,
            bytes,
            shared,
        })
    }

    // Materialize the old readership only when a root leaves a restricted
    // ancestor. A dry run performs the same checks and rolls back the transaction.
    async fn preserve_inherited_access(
        &mut self,
        destination: &mind_domain::Item,
    ) -> Result<()> {
        let affected: Vec<(String, String)> = sqlx::query_as(
            "WITH RECURSIVE ancestors(root, id, parent, visibility) AS (
                SELECT i.id, p.id, p.parent, p.visibility FROM selected s
                JOIN items i ON i.id = s.id JOIN items p ON p.id = i.parent
                UNION ALL SELECT a.root, p.id, p.parent, p.visibility FROM ancestors a JOIN items p ON p.id = a.parent
             ), retained(id, parent) AS (
                SELECT id, parent FROM items WHERE id = $1
                UNION ALL SELECT i.id, i.parent FROM items i JOIN retained r ON i.id = r.parent
             )
             SELECT DISTINCT i.id, i.author FROM ancestors a JOIN items i ON i.id = a.root
             WHERE a.visibility <> 'workspace' AND a.id NOT IN (SELECT id FROM retained)"
        )
        .bind(&destination.id)
        .fetch_all(&mut *self.tx)
        .await
        .db()?;

        for (root, author) in affected {
            let readers: Vec<String> = sqlx::query_scalar(
                "WITH RECURSIVE chain(id, parent, author, visibility) AS (
                    SELECT id, parent, author, visibility FROM items WHERE id = $1
                    UNION ALL SELECT i.id, i.parent, i.author, i.visibility FROM chain c JOIN items i ON i.id = c.parent
                 )
                 SELECT m.user_id FROM members m WHERE m.workspace_id = $2 AND NOT EXISTS (
                     SELECT 1 FROM chain c WHERE c.visibility <> 'workspace' AND c.author <> m.user_id
                     AND NOT EXISTS (SELECT 1 FROM grants g WHERE g.item_id = c.id AND g.user_id = m.user_id)
                 )"
            )
            .bind(&root)
            .bind(&destination.workspace_id)
            .fetch_all(&mut *self.tx)
            .await
            .db()?;

            if !readers.contains(&author) {
                return Err(Error::Invalid(
                    "The original author would lose inherited access",
                ));
            }

            sqlx::query("UPDATE items SET visibility = 'restricted' WHERE id = $1")
                .bind(&root)
                .execute(&mut *self.tx)
                .await
                .db()?;
            sqlx::query("DELETE FROM grants WHERE item_id = $1")
                .bind(&root)
                .execute(&mut *self.tx)
                .await
                .db()?;

            for reader in readers {
                if reader != author {
                    sqlx::query("INSERT INTO grants (item_id, user_id) VALUES ($1, $2)")
                        .bind(&root)
                        .bind(reader)
                        .execute(&mut *self.tx)
                        .await
                        .db()?;
                }
            }
        }

        Ok(())
    }

    pub async fn transfer_staged(
        &mut self,
        destination: &mind_domain::Item,
        copies: &BTreeMap<String, String>,
        remap: impl Fn(&[u8]) -> Result<Vec<u8>>,
    ) -> Result<()> {
        for (old, new) in copies {
            for sql in [
                "UPDATE items SET asset_id = $1 WHERE asset_id = $2 AND id IN (SELECT id FROM moving)",
                "UPDATE document_assets SET asset_id = $1 WHERE asset_id = $2 AND document_id IN (SELECT id FROM moving)",
            ] {
                sqlx::query(sql)
                    .bind(new)
                    .bind(old)
                    .execute(&mut *self.tx)
                    .await
                    .db()?;
            }

            sqlx::query("DELETE FROM moving_assets WHERE id = $1")
                .bind(old)
                .execute(&mut *self.tx)
                .await
                .db()?;
        }

        if !copies.is_empty() {
            let docs: Vec<String> = sqlx::query_scalar(
                "SELECT id FROM items WHERE kind = 'document' AND id IN (SELECT id FROM moving)"
            )
            .fetch_all(&mut *self.tx)
            .await
            .db()?;

            for doc in docs {
                let states: Vec<(String, Vec<u8>)> = sqlx::query_as(
                    "SELECT r.id, s.state FROM revisions r JOIN revision_state s ON s.revision_id = r.id WHERE r.item_id = $1"
                )
                .bind(&doc)
                .fetch_all(&mut *self.tx)
                .await
                .db()?;
                let mut changed = false;

                for (revision, state) in states {
                    let mapped = remap(&state)?;

                    if mapped != state {
                        sqlx::query(
                            "UPDATE revision_state SET state = $1 WHERE revision_id = $2",
                        )
                        .bind(mapped)
                        .bind(revision)
                        .execute(&mut *self.tx)
                        .await
                        .db()?;
                        changed = true;
                    }
                }

                if changed {
                    sqlx::query("UPDATE items SET epoch = epoch + 1 WHERE id = $1")
                        .bind(doc)
                        .execute(&mut *self.tx)
                        .await
                        .db()?;
                }
            }
        }

        sqlx::query(
            "UPDATE items SET workspace_id = $1, parent = CASE WHEN id IN (SELECT id FROM selected) THEN $2 ELSE parent END
             WHERE id IN (SELECT id FROM moving)"
        )
        .bind(&destination.workspace_id)
        .bind(&destination.id)
        .execute(&mut *self.tx)
        .await
        .db()?;

        sqlx::query("UPDATE assets SET workspace_id = $1 WHERE id IN (SELECT id FROM moving_assets)")
            .bind(&destination.workspace_id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        for statement in [
            "DROP TABLE moving_assets",
            "DROP TABLE moving",
            "DROP TABLE selected",
        ] {
            sqlx::query(statement)
                .execute(&mut *self.tx)
                .await
                .db()?;
        }

        Ok(())
    }
}
