use connectrpc::{RequestContext, Response, ServiceRequest, ServiceResult};
use mind_application::App;
use mind_domain as domain;

use crate::{failure, proto::mind::v1::*, session};

pub(crate) struct Workspaces(pub App);

impl WorkspaceService for Workspaces {
    async fn get_session<'a>(
        &'a self,
        ctx: RequestContext,
        _request: ServiceRequest<'_, GetSessionRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<GetSessionResponse> + Send + use<'a>>
    {
        let settings = &self.0.settings;
        let mut response = GetSessionResponse {
            local_login: settings.local,
            google_login: settings.google,
            open_registration: settings.open,
            origin: settings.origin.clone(),
            ..Default::default()
        };

        if let Ok(session) = session(&ctx) {
            response.operator = self.0.is_operator(&session.user);
            response.user = User::from(session.user.clone()).into();
            response.workspaces = self
                .0
                .workspaces(&session.user)
                .await
                .map_err(failure)?
                .into_iter()
                .map(Into::into)
                .collect();
        }

        Response::ok(response)
    }

    async fn create_organization<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, CreateOrganizationRequest>,
    ) -> ServiceResult<
        impl connectrpc::Encodable<CreateOrganizationResponse> + Send + use<'a>,
    > {
        let session = session(&ctx)?;
        let workspace = self
            .0
            .create_organization(&session.user, request.name)
            .await
            .map_err(failure)?;

        Response::ok(CreateOrganizationResponse {
            workspace: Workspace::from(workspace).into(),
            ..Default::default()
        })
    }

    async fn get_members<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, GetMembersRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<GetMembersResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let (members, invitations) = self
            .0
            .members(
                &session.user,
                request.workspace_id,
            )
            .await
            .map_err(failure)?;

        Response::ok(GetMembersResponse {
            members: members
                .into_iter()
                .map(|m| Member {
                    user: User::from(m.user).into(),
                    role: m.role.key().into(),
                    ..Default::default()
                })
                .collect(),
            invitations: invitations
                .into_iter()
                .map(|invite| Invitation {
                    id: invite.id,
                    email: invite.email,
                    role: invite.role.key().into(),
                    expires_at: invite.expires_at as f64,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
    }

    async fn invite<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, InviteRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<InviteResponse> + Send + use<'a>> {
        let session = session(&ctx)?;
        let role = domain::Role::parse(request.role).map_err(failure)?;
        let url = self
            .0
            .invite(
                &session.user,
                request.workspace_id,
                request.email,
                role,
            )
            .await
            .map_err(failure)?;

        Response::ok(InviteResponse { url, ..Default::default() })
    }

    async fn accept_invite<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, AcceptInviteRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<AcceptInviteResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let workspace = self
            .0
            .accept_invite(&session.user, request.token)
            .await
            .map_err(failure)?;

        Response::ok(AcceptInviteResponse {
            workspace: Workspace::from(workspace).into(),
            ..Default::default()
        })
    }

    async fn revoke_invite<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, RevokeInviteRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<RevokeInviteResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        self.0
            .revoke_invite(
                &session.user,
                request.workspace_id,
                request.id,
            )
            .await
            .map_err(failure)?;

        Response::ok(RevokeInviteResponse::default())
    }

    async fn change_member<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ChangeMemberRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ChangeMemberResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let role = (!request.role.is_empty())
            .then(|| domain::Role::parse(request.role))
            .transpose()
            .map_err(failure)?;

        self.0
            .change_member(
                &session.user,
                request.workspace_id,
                request.user_id,
                role,
            )
            .await
            .map_err(failure)?;

        Response::ok(ChangeMemberResponse::default())
    }

    async fn manage_organization<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ManageOrganizationRequest>,
    ) -> ServiceResult<
        impl connectrpc::Encodable<ManageOrganizationResponse> + Send + use<'a>,
    > {
        let session = session(&ctx)?;
        self.0
            .manage_organization(
                &session.user,
                request.workspace_id,
                (!request.delete).then_some(request.name),
            )
            .await
            .map_err(failure)?;

        Response::ok(ManageOrganizationResponse::default())
    }

    async fn list_sessions<'a>(
        &'a self,
        ctx: RequestContext,
        _request: ServiceRequest<'_, ListSessionsRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ListSessionsResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let sessions = self
            .0
            .sessions(&session.user)
            .await
            .map_err(failure)?;

        Response::ok(ListSessionsResponse {
            sessions: sessions
                .into_iter()
                .map(|device| Session {
                    current: session.id == device.id,
                    id: device.id,
                    device: device.device,
                    created_at: device.created_at as f64,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
    }

    async fn revoke_session<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, RevokeSessionRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<RevokeSessionResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        self.0
            .revoke_session(&session.user, request.id)
            .await
            .map_err(failure)?;

        Response::ok(RevokeSessionResponse::default())
    }
}
