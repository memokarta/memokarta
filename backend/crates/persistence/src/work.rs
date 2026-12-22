use mind_domain::{Error, EventQuery, Occurrence, Result, Rule, Work, now};
use sqlx::{Row, any::AnyRow};

use crate::{DbResult, Store, decode, encode, items::nonempty};

fn work(row: &AnyRow) -> Result<Work> {
    Ok(Work {
        id: row.try_get("id").db()?,
        board_id: row.try_get("board_id").db()?,
        agent_id: row
            .try_get::<Option<String>, _>("agent_id")
            .db()?
            .unwrap_or_default(),
        instruction: row.try_get("instruction").db()?,
        status: row.try_get("status").db()?,
        result: row.try_get("result").db()?,
        created_at: row.try_get("created_at").db()?,
        selection: decode(&row.try_get::<String, _>("selection").db()?)?,
    })
}

impl Store {
    pub async fn queue(&mut self, value: &Work, user: &str, rule: &str) -> Result<()> {
        sqlx::query(
            "INSERT INTO requests
             (id, board_id, user_id, agent_id, rule_id, selection, instruction, status, result, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'pending','',$8)",
        )
        .bind(&value.id)
        .bind(&value.board_id)
        .bind(user)
        .bind(nonempty(&value.agent_id))
        .bind(nonempty(rule))
        .bind(encode(&value.selection)?)
        .bind(&value.instruction)
        .bind(value.created_at)
        .execute(&mut *self.tx)
        .await
        .db()?;

        sqlx::query("INSERT INTO request_events (request_id) VALUES ($1)")
            .bind(&value.id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }

    pub async fn list_work(
        &mut self,
        board: &str,
        user: &str,
        agent: &str,
    ) -> Result<Vec<Work>> {
        sqlx::query(
            "SELECT * FROM requests WHERE board_id = $1 AND user_id = $2
             AND ($3 = '' OR agent_id IS NULL OR agent_id = $3)
             ORDER BY created_at DESC LIMIT 200",
        )
        .bind(board)
        .bind(user)
        .bind(agent)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(work)
        .collect()
    }

    pub async fn request(&mut self, id: &str, user: &str) -> Result<Work> {
        let row = sqlx::query("SELECT * FROM requests WHERE id = $1 AND user_id = $2")
            .bind(id)
            .bind(user)
            .fetch_one(&mut *self.tx)
            .await
            .db()?;

        work(&row)
    }

    pub async fn transition(&mut self, work: &Work, previous: &str) -> Result<()> {
        let row = sqlx::query(
            "UPDATE requests SET agent_id = $1, status = $2, result = $3
             WHERE id = $4 AND status = $5",
        )
        .bind(nonempty(&work.agent_id))
        .bind(&work.status)
        .bind(&work.result)
        .bind(&work.id)
        .bind(previous)
        .execute(&mut *self.tx)
        .await
        .db()?;

        if row.rows_affected() != 1 {
            return Err(Error::Conflict(
                "Another agent updated this request",
            ));
        }

        Ok(())
    }

    pub async fn latest_event(&mut self) -> Result<i64> {
        sqlx::query_scalar("SELECT COALESCE(MAX(sequence), 0) FROM request_events")
            .fetch_one(&mut *self.tx)
            .await
            .db()
    }

    pub async fn events(
        &mut self,
        query: &EventQuery,
        user: &str,
        agent: &str,
    ) -> Result<Vec<Occurrence>> {
        let earliest = now().saturating_sub(query.max_age);

        sqlx::query(
            "SELECT e.sequence, r.* FROM request_events e JOIN requests r ON r.id = e.request_id
             WHERE r.board_id = $1 AND r.user_id = $2 AND (r.agent_id IS NULL OR r.agent_id = $3)
               AND e.sequence > $4 AND r.created_at >= $5 AND r.status = 'pending'
             ORDER BY e.sequence LIMIT $6",
        )
        .bind(&query.board_id)
        .bind(user)
        .bind(agent)
        .bind(query.since.unwrap_or_default())
        .bind(earliest)
        .bind(query.limit + 1)
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(|row| Ok(Occurrence {
            sequence: row.try_get("sequence").db()?,
            request: work(row)?,
        }))
        .collect()
    }

    pub async fn rules(&mut self, board: &str, user: &str) -> Result<Vec<Rule>> {
        sqlx::query(
            "SELECT r.* FROM rules r JOIN agents a ON r.agent_id = a.id
             WHERE r.board_id = $1 AND a.user_id = $2 AND COALESCE(a.grant_until, a.expires_at) > $3",
        )
        .bind(board)
        .bind(user)
        .bind(now())
        .fetch_all(&mut *self.tx)
        .await
        .db()?
        .iter()
        .map(|row| {
            Ok(Rule {
                id: row.try_get("id").db()?,
                kind: row.try_get("kind").db()?,
                instruction: row.try_get("instruction").db()?,
                agent_id: row.try_get("agent_id").db()?,
                group_id: row.try_get("group_id").db()?,
                trigger_source: row.try_get("trigger_source").db()?,
            })
        })
        .collect()
    }

    pub async fn add_rule(&mut self, board: &str, rule: &Rule) -> Result<()> {
        sqlx::query(
            "INSERT INTO rules (id, board_id, kind, instruction, agent_id, group_id, trigger_source)
             VALUES ($1,$2,$3,$4,$5,$6,$7)",
        )
        .bind(&rule.id)
        .bind(board)
        .bind(&rule.kind)
        .bind(&rule.instruction)
        .bind(&rule.agent_id)
        .bind(&rule.group_id)
        .bind(&rule.trigger_source)
        .execute(&mut *self.tx)
        .await
        .db()?;

        Ok(())
    }

    pub async fn remove_rule(&mut self, board: &str, id: &str) -> Result<()> {
        sqlx::query("DELETE FROM rules WHERE board_id = $1 AND id = $2")
            .bind(board)
            .bind(id)
            .execute(&mut *self.tx)
            .await
            .db()?;

        Ok(())
    }
}

impl Store {
    pub async fn rule_owners(&mut self, board: &str, editor: &str) -> Result<Vec<String>> {
        sqlx::query_scalar(
            "SELECT DISTINCT a.user_id FROM rules r JOIN agents a ON r.agent_id = a.id
             WHERE r.board_id = $1 AND COALESCE(a.grant_until, a.expires_at) > $2
               AND (r.trigger_source = 'workspace' OR a.user_id = $3)",
        )
        .bind(board)
        .bind(now())
        .bind(editor)
        .fetch_all(&mut *self.tx)
        .await
        .db()
    }
}
