use connectrpc::{RequestContext, Response, ServiceRequest, ServiceResult};
use mind_application::App;
use mind_domain as domain;

use crate::{failure, proto::mind::v1::*, session};

pub(crate) struct Agents(pub App);

impl AgentService for Agents {
    async fn list_agents<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ListAgentsRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ListAgentsResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let agents = self
            .0
            .agents(
                &session.user,
                request.workspace_id,
            )
            .await
            .map_err(failure)?;

        Response::ok(ListAgentsResponse {
            agents: agents
                .into_iter()
                .map(|agent| Agent {
                    id: agent.id,
                    name: agent.name,
                    scopes: agent.scopes,
                    created_at: agent.created_at as f64,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
    }

    async fn connect_agent<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ConnectAgentRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ConnectAgentResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let token = self
            .0
            .connect_agent(
                &session.user,
                request.workspace_id,
                request.name,
                request.to_owned_message().scopes,
            )
            .await
            .map_err(failure)?;

        Response::ok(ConnectAgentResponse { token, ..Default::default() })
    }

    async fn revoke_agent<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, RevokeAgentRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<RevokeAgentResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        self.0
            .revoke_agent(&session.user, request.id)
            .await
            .map_err(failure)?;

        Response::ok(RevokeAgentResponse::default())
    }

    async fn request_work<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, RequestWorkRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<RequestWorkResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let input = request.to_owned_message();
        let selection = domain::Selection {
            placements: input.placements,
            excerpt: input.excerpt,
            screenshot_id: input.screenshot_id,
            ..Default::default()
        };
        let id = self
            .0
            .request_work(
                &session.user,
                &input.board_id,
                &input.instruction,
                &input.agent_id,
                selection,
            )
            .await
            .map_err(failure)?;

        Response::ok(RequestWorkResponse { id, ..Default::default() })
    }

    async fn list_work<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ListWorkRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ListWorkResponse> + Send + use<'a>> {
        let session = session(&ctx)?;
        let actor = domain::Actor::Human(session.user.clone());
        let requests = self
            .0
            .list_work(&actor, request.board_id)
            .await
            .map_err(failure)?;
        let rules = self
            .0
            .rules(&actor, request.board_id)
            .await
            .map_err(failure)?;

        Response::ok(ListWorkResponse {
            requests: requests
                .into_iter()
                .map(|work| Work {
                    id: work.id,
                    instruction: work.instruction,
                    status: work.status,
                    created_at: work.created_at as f64,
                    result: work.result,
                    agent_id: work.agent_id,
                    excerpt: work.selection.excerpt,
                    placements: work.selection.placements,
                    ..Default::default()
                })
                .collect(),
            rules: rules
                .into_iter()
                .map(|rule| Rule {
                    id: rule.id,
                    kind: rule.kind,
                    instruction: rule.instruction,
                    agent_id: rule.agent_id,
                    group_id: rule.group_id,
                    trigger_source: rule.trigger_source,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
    }

    async fn cancel_work<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, CancelWorkRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<CancelWorkResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        self.0
            .transition(
                &domain::Actor::Human(session.user.clone()),
                request.id,
                domain::Transition::Cancel,
            )
            .await
            .map_err(failure)?;

        Response::ok(CancelWorkResponse::default())
    }

    async fn set_rule<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, SetRuleRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<SetRuleResponse> + Send + use<'a>> {
        let session = session(&ctx)?;
        let rule = request
            .to_owned_message()
            .rule
            .into_option()
            .ok_or_else(|| {
                failure(domain::Error::Invalid(
                    "Rule required",
                ))
            })?;

        self.0
            .set_rule(
                &domain::Actor::Human(session.user.clone()),
                request.board_id,
                domain::Rule {
                    id: rule.id,
                    kind: rule.kind,
                    instruction: rule.instruction,
                    agent_id: rule.agent_id,
                    group_id: rule.group_id,
                    trigger_source: rule.trigger_source,
                },
                request.remove,
            )
            .await
            .map_err(failure)?;

        Response::ok(SetRuleResponse::default())
    }
}
