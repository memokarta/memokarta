use std::collections::BTreeSet;

use mind_domain::{Error, Result};
use sqlx::Row;

use crate::{DbResult, Store, encode};

impl Store {
    // Both workspace locks are held until commit. The temporary tables are
    // transaction-local on rollback and explicitly dropped before commit.
    pub async fn stage_boards(
        &mut self,
        home: &str,
        roots: &BTreeSet<String>,
        destination: &str,
    ) -> Result<(u32, i64)> {
        macro_rules! tree {
            ($ids:literal) => {
                concat!(
                    "WITH RECURSIVE tree(id) AS (
                        SELECT id FROM items WHERE id IN (", $ids, ") AND parent = $2 AND kind = 'board'
                        UNION ALL SELECT i.id FROM items i JOIN tree t ON i.parent = t.id
                     ) INSERT INTO moving SELECT id FROM tree"
                )
            };
        }

        let query = if self.sqlite {
            tree!("SELECT value FROM json_each($1)")
        } else {
            tree!("SELECT jsonb_array_elements_text($1::jsonb)")
        };

        sqlx::query("CREATE TEMP TABLE moving (id TEXT PRIMARY KEY)")
            .execute(&mut *self.tx)
            .await
            .db()?;

        sqlx::query(query)
            .bind(encode(roots)?)
            .bind(home)
            .execute(&mut *self.tx)
            .await
            .db()?;

        let selected: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM items WHERE parent = $1 AND id IN (SELECT id FROM moving)",
        )
        .bind(home)
        .fetch_all(&mut *self.tx)
        .await
        .db()?;

        if selected.len() != roots.len() {
            return Err(Error::Invalid(
                "Select top-level boards from Personal Home",
            ));
        }

        let blocked: Option<String> = sqlx::query_scalar(
            "SELECT 'Include linked items together or remove external links' FROM document_links
                WHERE (document_id IN (SELECT id FROM moving)) <> (item_id IN (SELECT id FROM moving))
             UNION ALL SELECT 'Remove external placements before moving boards' FROM placements
                WHERE (board_id IN (SELECT id FROM moving)) <> (item_id IN (SELECT id FROM moving))
                AND NOT (board_id = $1 AND item_id IN (SELECT id FROM items WHERE parent = $1))
             UNION ALL SELECT 'A restricted reader is not a member of the destination' FROM grants g
                WHERE g.item_id IN (SELECT id FROM moving)
                AND NOT EXISTS (SELECT 1 FROM members m WHERE m.workspace_id = $2 AND m.user_id = g.user_id)
             LIMIT 1"
        )
        .bind(home)
        .bind(destination)
        .fetch_optional(&mut *self.tx)
        .await
        .db()?;

        if let Some(reason) = blocked {
            return Err(Error::validation(reason));
        }

        let collections = sqlx::query(
            "SELECT i.id, s.state FROM items i JOIN revisions r ON r.item_id = i.id AND r.version = i.version
             JOIN revision_state s ON s.revision_id = r.id
             WHERE i.kind = 'collection' AND i.workspace_id = (SELECT workspace_id FROM items WHERE id = $1)"
        )
        .bind(home)
        .fetch_all(&mut *self.tx)
        .await
        .db()?;
        let moving: BTreeSet<String> = sqlx::query_scalar("SELECT id FROM moving")
            .fetch_all(&mut *self.tx)
            .await
            .db()?
            .into_iter()
            .collect();

        for row in collections {
            let state: Vec<u8> = row.try_get("state").db()?;

            if !state.is_empty() {
                let picks: Vec<String> =
                    serde_json::from_slice(&state).map_err(Error::internal)?;
                let included = moving.contains(&row.try_get::<String, _>("id").db()?);

                if picks
                    .iter()
                    .any(|id| moving.contains(id) != included)
                {
                    return Err(Error::Invalid(
                        "Remove cross-workspace collection picks first",
                    ));
                }
            }
        }

        sqlx::query(
            "CREATE TEMP TABLE moving_assets AS
             SELECT asset_id AS id FROM items WHERE id IN (SELECT id FROM moving) AND asset_id IS NOT NULL
             UNION SELECT asset_id FROM document_assets WHERE document_id IN (SELECT id FROM moving)"
        )
        .execute(&mut *self.tx)
        .await
        .db()?;

        let shared: Option<String> = sqlx::query_scalar(
            "SELECT asset_id FROM items WHERE asset_id IN (SELECT id FROM moving_assets)
                AND id NOT IN (SELECT id FROM moving)
             UNION ALL SELECT asset_id FROM document_assets WHERE asset_id IN (SELECT id FROM moving_assets)
                AND document_id NOT IN (SELECT id FROM moving) LIMIT 1"
        )
        .fetch_optional(&mut *self.tx)
        .await
        .db()?;

        if shared.is_some() {
            return Err(Error::Invalid(
                "An attachment is also used outside these boards",
            ));
        }

        let bytes = sqlx::query_scalar(
            "SELECT CAST(COALESCE(SUM(size_bytes), 0) AS BIGINT) FROM assets WHERE id IN (SELECT id FROM moving_assets)"
        )
        .fetch_one(&mut *self.tx)
        .await
        .db()?;

        Ok((moving.len() as u32, bytes))
    }

    pub async fn transfer_staged(
        &mut self,
        home: &str,
        destination: &mind_domain::Workspace,
    ) -> Result<()> {
        sqlx::query(
            "UPDATE items SET workspace_id = $1, parent = CASE WHEN parent = $2 THEN $3 ELSE parent END
             WHERE id IN (SELECT id FROM moving)"
        )
        .bind(&destination.id)
        .bind(home)
        .bind(&destination.home)
        .execute(&mut *self.tx)
        .await
        .db()?;

        sqlx::query(
            "UPDATE assets SET workspace_id = $1 WHERE id IN (SELECT id FROM moving_assets)"
        )
        .bind(&destination.id)
        .execute(&mut *self.tx)
        .await
        .db()?;

        for statement in ["DROP TABLE moving_assets", "DROP TABLE moving"] {
            sqlx::query(statement)
                .execute(&mut *self.tx)
                .await
                .db()?;
        }

        Ok(())
    }
}
