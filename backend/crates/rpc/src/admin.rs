use connectrpc::{RequestContext, Response, ServiceRequest, ServiceResult};
use mind_application::App;
use mind_domain as domain;

use crate::{failure, proto::mind::v1::*, session};

pub(crate) struct Admin(pub App);

fn summary(value: domain::WorkspaceSummary) -> WorkspaceSummary {
    WorkspaceSummary {
        id: value.id,
        name: value.name,
        personal: value.personal,
        owner_name: value.owner_name,
        owner_email: value.owner_email,
        created_at: value.created_at as f64,
        storage_used_bytes: value.storage_used_bytes,
        member_count: value.member_count,
        item_count: value.item_count,
        quotas: WorkspaceQuotas {
            storage_bytes: value.quotas.storage_bytes,
            member_limit: value.quotas.member_limit,
            item_limit: value.quotas.item_limit,
            ..Default::default()
        }
        .into(),
        ..Default::default()
    }
}

fn admin_user(value: domain::AdminUser) -> AdminUser {
    AdminUser {
        id: value.id,
        name: value.name,
        email: value.email,
        operator: value.operator,
        created_at: value.created_at as f64,
        workspace_count: value.workspace_count,
        ..Default::default()
    }
}

impl AdminService for Admin {
    async fn get_overview<'a>(
        &'a self,
        ctx: RequestContext,
        _request: ServiceRequest<'_, GetOverviewRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<GetOverviewResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let overview = self
            .0
            .admin_overview(&session.user)
            .await
            .map_err(failure)?;

        Response::ok(GetOverviewResponse {
            total_users: overview.total_users,
            default_storage_quota_bytes: overview.default_storage_quota_bytes,
            workspaces: overview
                .workspaces
                .into_iter()
                .map(summary)
                .collect(),
            users: overview
                .users
                .into_iter()
                .map(admin_user)
                .collect(),
            ..Default::default()
        })
    }

    async fn set_workspace_quotas<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, SetWorkspaceQuotasRequest>,
    ) -> ServiceResult<
        impl connectrpc::Encodable<SetWorkspaceQuotasResponse> + Send + use<'a>,
    > {
        let session = session(&ctx)?;
        let input = request.to_owned_message();
        let quotas = input
            .quotas
            .into_option()
            .map(|q| domain::WorkspaceQuotas {
                storage_bytes: q.storage_bytes,
                member_limit: q.member_limit,
                item_limit: q.item_limit,
            })
            .unwrap_or_default();
        let updated = self
            .0
            .set_workspace_quotas(
                &session.user,
                &input.workspace_id,
                quotas,
            )
            .await
            .map_err(failure)?;

        Response::ok(SetWorkspaceQuotasResponse {
            workspace: summary(updated).into(),
            ..Default::default()
        })
    }

    async fn set_operator<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, SetOperatorRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<SetOperatorResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let updated = self
            .0
            .set_operator(
                &session.user,
                request.user_id,
                request.operator,
            )
            .await
            .map_err(failure)?;

        Response::ok(SetOperatorResponse {
            user: admin_user(updated).into(),
            ..Default::default()
        })
    }
}
