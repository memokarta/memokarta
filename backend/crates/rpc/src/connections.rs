use connectrpc::{RequestContext, Response, ServiceRequest, ServiceResult};
use mind_application::App;

use crate::{failure, proto::mind::v1::*, session};

pub(crate) struct Connections(pub App);

impl McpService for Connections {
    async fn list_connections<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ListConnectionsRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ListConnectionsResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let connections = self
            .0
            .connections(
                &session.user,
                request.workspace_id,
            )
            .await
            .map_err(failure)?;

        Response::ok(ListConnectionsResponse {
            connections: connections
                .into_iter()
                .map(|connection| McpConnection {
                    id: connection.id,
                    name: connection.name,
                    restricted_workspace_id: if connection.account_access {
                        String::new()
                    } else {
                        connection.workspace_id
                    },
                    scopes: connection.scopes,
                    created_at: connection.created_at as f64,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
    }

    async fn create_token<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, CreateTokenRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<CreateTokenResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let token = self
            .0
            .create_token(
                &session.user,
                request.workspace_id,
                request.name,
                request.to_owned_message().scopes,
            )
            .await
            .map_err(failure)?;

        Response::ok(CreateTokenResponse { token, ..Default::default() })
    }

    async fn revoke_connection<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, RevokeConnectionRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<RevokeConnectionResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        self.0
            .revoke_connection(&session.user, request.id)
            .await
            .map_err(failure)?;

        Response::ok(RevokeConnectionResponse::default())
    }
}
