use std::collections::HashSet;

use mind_collaboration::layout;
use mind_domain::{
    Actor, Error, EventQuery, Item, KINDS, Layout, Occurrence, Result, Rule, Selection,
    Transition, User, Work, id, now,
};
use mind_persistence::Store;

use crate::{App, access::access};

fn instruction(text: &str) -> Result<String> {
    let value = text.trim();

    if value.is_empty() || value.len() > 16_000 {
        return Err(Error::Invalid(
            "Invalid agent instruction",
        ));
    }

    Ok(value.into())
}

fn pending(
    board: &Item,
    text: &str,
    agent: &str,
    mut selection: Selection,
) -> Result<Work> {
    selection.version = board.version;

    Ok(Work {
        id: id(),
        board_id: board.id.clone(),
        instruction: instruction(text)?,
        agent_id: agent.to_owned(),
        selection,
        status: "pending".into(),
        result: String::new(),
        created_at: now(),
    })
}

async fn check_agent(
    store: &mut Store,
    board: &Item,
    user: &User,
    agent_id: &str,
) -> Result<()> {
    let grants = store
        .agents(&user.id, &board.workspace_id)
        .await?;

    if !grants.iter().any(|grant| {
        grant.id == agent_id
            && grant
                .scopes
                .iter()
                .any(|scope| scope == "requests:manage")
    }) {
        return Err(Error::Forbidden);
    }

    Ok(())
}

async fn visible_layout(store: &mut Store, board: &mut Item, user: &str) -> Result<Layout> {
    if !board.is_board() {
        return Err(Error::Invalid(
            "Expected a board",
        ));
    }

    store.load_state(board).await?;

    let mut visible = layout(&board.state)?;
    let allowed: HashSet<_> = store
        .visible_children(board, user)
        .await?
        .into_iter()
        .map(|item| item.id)
        .collect();

    visible.retain(|p| allowed.contains(&p.item_id));

    Ok(visible)
}

fn available(layout: &Layout, selection: &Selection) -> bool {
    selection
        .placements
        .iter()
        .all(|id| layout.placements.contains_key(id))
}

impl App {
    pub async fn request_work(
        &self,
        user: &User,
        board_id: &str,
        text: &str,
        agent_id: &str,
        selection: Selection,
    ) -> Result<String> {
        let mut store = self.db.begin().await?;
        let (_, mut board) = access(
            &mut store,
            &Actor::Human(user.clone()),
            board_id,
            "requests:manage",
        )
        .await?;

        if !agent_id.is_empty() {
            check_agent(
                &mut store, &board, user, agent_id,
            )
            .await?;
        }

        let visible = visible_layout(
            &mut store, &mut board, &user.id,
        )
        .await?;

        if !available(&visible, &selection) || selection.excerpt.len() > 32_000 {
            return Err(Error::Invalid(
                "Invalid request selection",
            ));
        }

        if !selection.screenshot_id.is_empty() {
            let file = store.asset(&selection.screenshot_id).await?;

            if file.workspace_id != board.workspace_id
                || file.uploader != user.id
                || file.media_type != "image/png"
            {
                return Err(Error::Forbidden);
            }
        }

        let request = pending(
            &board, text, agent_id, selection,
        )?;

        store.queue(&request, &user.id, "").await?;
        self.finish(store, &board).await?;

        Ok(request.id)
    }

    pub async fn list_work(&self, actor: &Actor, board_id: &str) -> Result<Vec<Work>> {
        let mut store = self.db.begin().await?;
        let (_, mut board) = access(
            &mut store,
            actor,
            board_id,
            "requests:manage",
        )
        .await?;
        let user = &actor.user().id;
        let mut result = store
            .list_work(
                board_id,
                user,
                actor.agent_id().unwrap_or_default(),
            )
            .await?;
        let visible = visible_layout(&mut store, &mut board, user).await?;

        result.retain(|request| available(&visible, &request.selection));

        Ok(result)
    }

    pub async fn transition(
        &self,
        actor: &Actor,
        request_id: &str,
        action: Transition,
    ) -> Result<Work> {
        let mut store = self.db.begin().await?;
        let user = &actor.user().id;
        let mut request = store.request(request_id, user).await?;
        let (_, mut board) = access(
            &mut store,
            actor,
            &request.board_id,
            "requests:manage",
        )
        .await?;
        let visible = visible_layout(&mut store, &mut board, user).await?;

        if !available(&visible, &request.selection) {
            return Err(Error::NotFound);
        }

        let previous = request.status.clone();

        match (actor, action) {
            (Actor::Human(_), Transition::Cancel)
                if matches!(
                    previous.as_str(),
                    "pending" | "claimed"
                ) =>
            {
                request.status = "cancelled".into();
            }
            (Actor::Agent(agent), Transition::Claim)
                if previous == "pending"
                    && (request.agent_id.is_empty() || request.agent_id == agent.id) =>
            {
                request.agent_id.clone_from(&agent.id);
                request.status = "claimed".into();
            }
            (Actor::Agent(agent), Transition::Resolve(text))
                if previous == "claimed" && request.agent_id == agent.id =>
            {
                request.result = instruction(&text)?;
                request.status = "resolved".into();
            }
            _ => {
                return Err(Error::Conflict(
                    "Request is unavailable for this action",
                ));
            }
        }

        store.transition(&request, &previous).await?;
        self.finish(store, &board).await?;

        Ok(request)
    }

    pub async fn rules(&self, actor: &Actor, board: &str) -> Result<Vec<Rule>> {
        let mut store = self.db.begin().await?;

        access(
            &mut store,
            actor,
            board,
            "automations:manage",
        )
        .await?;

        let mut rules = store.rules(board, &actor.user().id).await?;

        if let Some(agent) = actor.agent_id() {
            rules.retain(|rule| rule.agent_id == agent);
        }

        Ok(rules)
    }

    pub async fn set_rule(
        &self,
        actor: &Actor,
        board_id: &str,
        mut rule: Rule,
        remove: bool,
    ) -> Result<()> {
        let mut store = self.db.begin().await?;
        let (_, mut board) = access(
            &mut store,
            actor,
            board_id,
            "automations:manage",
        )
        .await?;
        let user = actor.user();

        if remove {
            let existing = store.rules(&board.id, &user.id).await?;

            if !existing.iter().any(|r| {
                r.id == rule.id
                    && actor
                        .agent_id()
                        .is_none_or(|id| id == r.agent_id)
            }) {
                return Err(Error::NotFound);
            }

            store.remove_rule(&board.id, &rule.id).await?;
        } else {
            check_agent(
                &mut store,
                &board,
                user,
                &rule.agent_id,
            )
            .await?;

            if actor
                .agent_id()
                .is_some_and(|id| id != rule.agent_id)
                || !matches!(
                    rule.trigger_source.as_str(),
                    "mine" | "workspace"
                )
                || (!rule.kind.is_empty() && !KINDS.contains(&rule.kind.as_str()))
            {
                return Err(Error::Invalid("Invalid rule"));
            }

            if !rule.group_id.is_empty() {
                let visible = visible_layout(
                    &mut store, &mut board, &user.id,
                )
                .await?;

                if !visible.placements.contains_key(&rule.group_id) {
                    return Err(Error::NotFound);
                }
            }

            rule.instruction = instruction(&rule.instruction)?;
            rule.id = id();

            store.add_rule(board_id, &rule).await?;
        }

        self.finish(store, &board).await
    }

    pub async fn poll_events(
        &self,
        actor: &Actor,
        query: &EventQuery,
    ) -> Result<(i64, Vec<Occurrence>, bool)> {
        let agent = actor.agent_id().ok_or(Error::Forbidden)?;
        let mut store = self.db.begin().await?;
        let (_, mut board) = access(
            &mut store,
            actor,
            &query.board_id,
            "requests:manage",
        )
        .await?;

        if query.since.is_none() {
            return Ok((
                store.latest_event().await?,
                vec![],
                false,
            ));
        }

        if !(1..=100).contains(&query.limit) || query.max_age < 0 {
            return Err(Error::Invalid(
                "Invalid poll limits",
            ));
        }

        let user = &actor.user().id;
        let mut events = store.events(query, user, agent).await?;
        let more = events.len() > query.limit as usize;
        events.truncate(query.limit as usize);

        let cursor = events
            .last()
            .map(|event| event.sequence)
            .or(query.since)
            .unwrap_or(0);

        if !events.is_empty() {
            let visible = visible_layout(&mut store, &mut board, user).await?;
            events.retain(|event| {
                available(
                    &visible,
                    &event.request.selection,
                )
            });
        }

        Ok((cursor, events, more))
    }
}

// Trigger only on additions and moves into a watched group. Persist the
// request in the same transaction as the human edit that caused it.
pub(crate) async fn apply_rules(
    store: &mut Store,
    editor: &User,
    board: &Item,
    before: &Layout,
    after: &Layout,
) -> Result<()> {
    for owner in store.rule_owners(&board.id, &editor.id).await? {
        match store
            .visible_item(
                &board.workspace_id,
                &owner,
                &board.id,
            )
            .await
        {
            Err(Error::NotFound) => continue,
            Err(error) => return Err(error),
            Ok(_) => {}
        }

        let visible = store.visible_children(board, &owner).await?;

        for rule in store.rules(&board.id, &owner).await? {
            if rule.trigger_source == "mine" && owner != editor.id {
                continue;
            }

            let mut selected = Vec::new();

            for place in after.placements.values() {
                let old = before.placements.get(&place.id);
                let entered = if rule.group_id.is_empty() {
                    old.is_none()
                } else {
                    place.group_id == rule.group_id
                        && old.is_none_or(|old| old.group_id != place.group_id)
                };

                if entered
                    && visible.iter().any(|item| {
                        item.id == place.item_id
                            && (rule.kind.is_empty() || item.kind == rule.kind)
                    })
                {
                    selected.push(place.id.clone());
                }
            }

            if !selected.is_empty() {
                let work = pending(
                    board,
                    &rule.instruction,
                    &rule.agent_id,
                    Selection {
                        placements: selected,
                        ..Selection::default()
                    },
                )?;

                store.queue(&work, &owner, &rule.id).await?;
            }
        }
    }

    Ok(())
}
