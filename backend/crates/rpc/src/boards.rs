use connectrpc::{RequestContext, Response, ServiceRequest, ServiceResult};
use mind_application::{App, PublicView};
use mind_domain as domain;

use crate::convert;
use crate::{failure, proto::mind::v1::*, session};

pub(crate) struct Boards(pub App);

impl BoardService for Boards {
    async fn get_collection<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, GetCollectionRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<GetCollectionResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let actor = domain::Actor::Human(session.user.clone());
        let (items, picked) = self
            .0
            .collection(&actor, request.id)
            .await
            .map_err(failure)?;

        Response::ok(GetCollectionResponse {
            items: convert::items(items, &session.user.id),
            picked,
            ..Default::default()
        })
    }

    async fn edit_collection<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, EditCollectionRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<EditCollectionResponse> + Send + use<'a>>
    {
        let actor = domain::Actor::Human(session(&ctx)?.user.clone());
        let change = request.to_owned_message();

        self.0
            .edit_collection_with_media(
                &actor,
                &change.id,
                &change.add,
                &change.remove,
                change
                    .media
                    .into_iter()
                    .map(|entry| (entry.id, entry.asset_id))
                    .collect(),
            )
            .await
            .map_err(failure)?;

        Response::ok(EditCollectionResponse::default())
    }

    async fn get_board<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, GetBoardRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<GetBoardResponse> + Send + use<'a>> {
        let session = session(&ctx)?;
        let (value, mut previews) = self
            .0
            .canvas(
                &domain::Actor::Human(session.user.clone()),
                request.id,
            )
            .await
            .map_err(failure)?;

        let media = self.0.media_previews(&value.items).await;
        let mut board = convert::board(value, &session.user.id);
        board.previews = media.into_iter().collect();

        for item in &mut board.items {
            if item.kind == "collection" {
                let preview = previews.remove(&item.id).unwrap_or_default();

                item.collection = CollectionPreview::from(preview).into();
            }
        }

        Response::ok(GetBoardResponse {
            board: board.into(),
            ..Default::default()
        })
    }

    async fn apply_changes<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ApplyChangesRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ApplyChangesResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let mut changes = request.to_owned_message();
        let pick = std::mem::take(&mut changes.pick)
            .into_option()
            .map(|pick| {
                (
                    pick.collection_id,
                    pick.item_id,
                    pick.remove,
                )
            });
        let version = self
            .0
            .apply_with_pick(
                &domain::Actor::Human(session.user.clone()),
                changes.into(),
                pick,
            )
            .await
            .map_err(failure)?;

        Response::ok(ApplyChangesResponse { version, ..Default::default() })
    }

    async fn get_item<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, GetItemRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<GetItemResponse> + Send + use<'a>> {
        let session = session(&ctx)?;
        let (mut item, backlinks) = self
            .0
            .inspect(
                &domain::Actor::Human(session.user.clone()),
                request.id,
            )
            .await
            .map_err(failure)?;

        Response::ok(GetItemResponse {
            state: std::mem::take(&mut item.state),
            item: convert::item(item, &session.user.id).into(),
            backlinks: convert::items(backlinks, &session.user.id),
            ..Default::default()
        })
    }

    async fn set_notes<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, SetNotesRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<SetNotesResponse> + Send + use<'a>> {
        let session = session(&ctx)?;
        let input = request.to_owned_message();
        let item = self
            .0
            .patch(
                &domain::Actor::Human(session.user.clone()),
                &input.id,
                input.version,
                domain::ContentPatch {
                    notes: Some(
                        input
                            .notes
                            .into_iter()
                            .map(Into::into)
                            .collect(),
                    ),
                    ..Default::default()
                },
                None,
            )
            .await
            .map_err(failure)?;

        Response::ok(SetNotesResponse {
            item: convert::item(item, &session.user.id).into(),
            ..Default::default()
        })
    }

    async fn update_item<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, UpdateItemRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<UpdateItemResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let input = request.to_owned_message();
        let content = input.content.into_option().ok_or_else(|| {
            failure(domain::Error::Invalid(
                "Content is required",
            ))
        })?;
        let item = self
            .0
            .update(
                &domain::Actor::Human(session.user.clone()),
                &input.id,
                input.version,
                content.into(),
            )
            .await
            .map_err(failure)?;

        Response::ok(UpdateItemResponse {
            item: convert::item(item, &session.user.id).into(),
            ..Default::default()
        })
    }

    async fn search<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, SearchRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<SearchResponse> + Send + use<'a>> {
        let session = session(&ctx)?;
        let query = domain::Search {
            query: request.query.to_owned(),
            tag: request.tag.to_owned(),
            kind: request.kind.to_owned(),
            offset: request.offset,
        };
        let mut items = self
            .0
            .search(
                &domain::Actor::Human(session.user.clone()),
                request.workspace_id,
                &query,
            )
            .await
            .map_err(failure)?;
        let more = items.len() > 100;

        items.truncate(100);

        Response::ok(SearchResponse {
            items: convert::items(items, &session.user.id),
            more,
            ..Default::default()
        })
    }

    async fn get_history<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, GetHistoryRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<GetHistoryResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let revisions = self
            .0
            .history(
                &domain::Actor::Human(session.user.clone()),
                request.id,
            )
            .await
            .map_err(failure)?;

        Response::ok(GetHistoryResponse {
            revisions: revisions
                .into_iter()
                .map(|rev| Revision {
                    id: rev.id,
                    version: rev.version,
                    actor: rev.actor,
                    action: rev.action,
                    preview: rev.preview,
                    created_at: rev.created_at as f64,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
    }

    async fn restore<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, RestoreRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<RestoreResponse> + Send + use<'a>> {
        let session = session(&ctx)?;
        self.0
            .restore(
                &domain::Actor::Human(session.user.clone()),
                request.id,
                request.revision_id,
                request.version,
            )
            .await
            .map_err(failure)?;

        Response::ok(RestoreResponse::default())
    }

    async fn set_visibility<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, SetVisibilityRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<SetVisibilityResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        self.0
            .set_visibility(
                &session.user,
                request.id,
                request.visibility,
                request.to_owned_message().readers,
            )
            .await
            .map_err(failure)?;

        Response::ok(SetVisibilityResponse::default())
    }

    async fn create_share<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, CreateShareRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<CreateShareResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let url = self
            .0
            .create_share(
                &session.user,
                request.id,
                request.nested,
            )
            .await
            .map_err(failure)?;

        Response::ok(CreateShareResponse { url, ..Default::default() })
    }

    async fn list_shares<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ListSharesRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ListSharesResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        let (shares, can_create) = self
            .0
            .shares(&session.user, request.id)
            .await
            .map_err(failure)?;

        Response::ok(ListSharesResponse {
            can_create,
            shares: shares
                .into_iter()
                .map(|share| Share {
                    id: share.id,
                    nested: share.nested,
                    created_at: share.created_at as f64,
                    url: share.url,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
    }

    async fn revoke_share<'a>(
        &'a self,
        ctx: RequestContext,
        request: ServiceRequest<'_, RevokeShareRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<RevokeShareResponse> + Send + use<'a>>
    {
        let session = session(&ctx)?;
        self.0
            .revoke_share(
                &session.user,
                request.share_id,
            )
            .await
            .map_err(failure)?;

        Response::ok(RevokeShareResponse::default())
    }

    async fn read_share<'a>(
        &'a self,
        _ctx: RequestContext,
        request: ServiceRequest<'_, ReadShareRequest>,
    ) -> ServiceResult<impl connectrpc::Encodable<ReadShareResponse> + Send + use<'a>> {
        let view = self
            .0
            .read_share(request.token, request.id)
            .await
            .map_err(failure)?;
        let mut response = ReadShareResponse::default();

        match view {
            PublicView::Board(board) => response.board = convert::board(*board, "").into(),
            PublicView::Document(doc) => response.document = convert::item(*doc, "").into(),
        }

        Response::ok(response)
    }
}
