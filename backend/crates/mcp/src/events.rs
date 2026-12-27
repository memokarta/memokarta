use mind_application::Event;
use rmcp::{ErrorData, service::SubscriptionContext};

use crate::Mind;

impl Mind {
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
                    if self.connection.account_access
                        || workspace == self.connection.workspace_id =>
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
