use chrono::{DateTime, Utc};
use mind_application::Event;
use mind_domain::EventQuery;
use rmcp::{
    ErrorData,
    model::{CustomRequest, CustomResult, ErrorCode},
    service::SubscriptionContext,
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::Mind;

const NAME: &str = "agent.requested";

#[derive(Deserialize)]
struct Filter {
    board_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Poll {
    name: String,
    arguments: Filter,
    cursor: Option<String>,
    max_events: Option<i64>,
    max_age_ms: Option<i64>,
}

fn invalid() -> ErrorData {
    ErrorData::invalid_params(
        "Invalid event filter or cursor",
        None,
    )
}

impl Mind {
    pub(crate) async fn events(
        &self,
        request: CustomRequest,
    ) -> Result<CustomResult, ErrorData> {
        if !self.allows("requests:manage") {
            return Err(ErrorData::new(
                ErrorCode::METHOD_NOT_FOUND,
                request.method,
                None,
            ));
        }

        let value = match request.method.as_str() {
            "events/list" => json!({
                "resultType": "complete",
                "events": [{
                    "name": NAME,
                    "description": "A new agent request is waiting on this board.",
                    "delivery": ["poll"],
                    "inputSchema": {
                        "type": "object",
                        "properties": {"board_id":{"type":"string"}},
                        "required":["board_id"],
                    },
                    "payloadSchema": {
                        "type":"object",
                        "properties":{"board_id":{"type":"string"},"request_id":{"type":"string"}},
                        "required":["board_id","request_id"]
                    }
                }]
            }),
            "events/poll" => {
                let input = request
                    .params_as::<Poll>()
                    .map_err(|_| invalid())?
                    .ok_or_else(invalid)?;

                self.poll(input).await?
            }
            _ => {
                return Err(ErrorData::new(
                    ErrorCode::METHOD_NOT_FOUND,
                    request.method,
                    None,
                ));
            }
        };

        Ok(CustomResult::new(value))
    }

    async fn poll(&self, input: Poll) -> Result<Value, ErrorData> {
        if input.name != NAME {
            return Err(invalid());
        }

        let prefix = format!(
            "{}:",
            input.arguments.board_id
        );
        let since = input
            .cursor
            .map(|cursor| {
                cursor
                    .strip_prefix(&prefix)
                    .and_then(|s| s.parse::<i64>().ok())
                    .filter(|value| *value >= 0)
                    .ok_or_else(invalid)
            })
            .transpose()?;
        let query = EventQuery {
            board_id: input.arguments.board_id,
            limit: input.max_events.unwrap_or(50).min(100),
            max_age: input.max_age_ms.unwrap_or(i64::MAX),
            since,
        };
        let (position, events, more) = self
            .app
            .poll_events(&self.actor(), &query)
            .await
            .map_err(|_| invalid())?;
        let events: Vec<_> = events
            .into_iter()
            .map(|event| {
                let request = event.request;
                let timestamp = DateTime::<Utc>::from_timestamp_millis(request.created_at);

                json!({
                    "eventId": request.id,
                    "name": NAME,
                    "timestamp": timestamp.map(|time|time.to_rfc3339()),
                    "data": {"board_id": request.board_id, "request_id": request.id},
                })
            })
            .collect();

        Ok(json!({
            "resultType":"complete",
            "events":events,
            "cursor":format!("{prefix}{position}"),
            "truncated":false,
            "hasMore":more,
            "nextPollMs":5000,
        }))
    }

    pub(crate) async fn listen_for_changes(
        &self,
        context: SubscriptionContext,
    ) -> Result<(), ErrorData> {
        let mut events = self.app.subscribe();
        let wanted = context
            .accepted()
            .resource_subscriptions
            .as_deref()
            .unwrap_or_default();

        loop {
            let change = tokio::select! {
                _ = context.cancelled() => return Ok(()),
                change = events.recv() => change,
            };

            let item = match change {
                Ok(Event::Changed { workspace, item })
                    if workspace == self.agent.workspace_id =>
                {
                    item
                }
                Ok(Event::AccessChanged) => {
                    if self
                        .app
                        .authenticate(&self.bearer)
                        .await
                        .is_err()
                    {
                        return Ok(());
                    }

                    continue;
                }
                Ok(_) => continue,
                Err(_) => return Ok(()),
            };
            let Ok(ids) = self
                .app
                .changed_resources(&self.bearer, &item)
                .await
            else {
                return Ok(());
            };

            for id in ids {
                let uri = format!("mind://item/{id}");

                if wanted.contains(&uri)
                    && context
                        .sink()
                        .notify_resource_updated(uri)
                        .await
                        .is_err()
                {
                    return Ok(());
                }
            }
        }
    }
}
