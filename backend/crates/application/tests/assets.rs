mod common;

use common::{identity, invite, setup};
use mind_domain::{Actor, Changes, Content, NewItem, Placement, Result, Role, id};

#[tokio::test]
async fn asset_bytes_follow_board_and_share_access() -> Result<()> {
    let (app, owner) = setup("sqlite::memory:").await?;
    let space = app
        .create_organization(&owner, "Studio")
        .await?;
    let login = identity("Viewer");
    let hash = invite(
        &app,
        &owner,
        &space.id,
        &login,
        Role::Viewer,
    )
    .await?;
    let (token, _) = app.sign_in(&login, &hash, "Viewer").await?;
    let viewer = Actor::Human(app.session(&token).await?.user);
    let actor = Actor::Human(owner.clone());
    let asset = app
        .upload(
            &actor,
            &space.id,
            "note.txt",
            "hello".into(),
        )
        .await?;

    assert!(app.download(&viewer, &asset.id).await.is_err());
    assert!(
        app.upload(
            &viewer,
            &space.id,
            "test",
            "x".into()
        )
        .await
        .is_err()
    );

    let item_id = id();

    app.apply(
        &actor,
        Changes {
            board_id: space.home.clone(),
            operation_id: id(),
            create: vec![NewItem {
                master: None,
                markdown: None,
                id: item_id.clone(),
                kind: "file".into(),
                collection_item_ids: Vec::new(),
                asset_id: asset.id.clone(),
                content: Content::default(),
            }],
            place: vec![Placement {
                id: id(),
                item_id: item_id.clone(),
                x: 0.,
                y: 0.,
                width: 140.,
                height: 140.,
                layer: 0,
                auto_height: false,
                group_id: String::new(),
                tab_id: String::new(),
                tabs: vec![],
            }],
            ..Default::default()
        },
    )
    .await?;

    let url = app
        .create_share(&owner, &space.home, false)
        .await?;
    let link = url.rsplit('/').next().unwrap();

    assert_eq!(
        app.download(&viewer, &asset.id).await?.1,
        "hello"
    );
    assert_eq!(
        app.public_download(link, &asset.id).await?.1,
        "hello"
    );

    app.set_visibility(
        &owner,
        &item_id,
        "private",
        vec![],
    )
    .await?;

    assert!(app.download(&viewer, &asset.id).await.is_err());
    assert!(
        app.public_download(link, &asset.id)
            .await
            .is_err()
    );

    // Deleting an organization also removes its stored file bytes.
    app.manage_organization(&owner, &space.id, None)
        .await?;
    assert!(app.download(&actor, &asset.id).await.is_err());

    Ok(())
}

#[tokio::test]
async fn direct_upload_tickets_are_single_use_and_respect_revocation_and_limits()
-> Result<()> {
    let (app, owner) = setup("sqlite::memory:").await?;
    let space = app
        .create_organization(&owner, "Studio")
        .await?;
    let writer_token = app
        .create_token(
            &owner,
            &space.id,
            "Uploader",
            vec!["knowledge:read".into(), "assets:write".into()],
        )
        .await?;
    let reader_token = app
        .create_token(
            &owner,
            &space.id,
            "Reader",
            vec!["knowledge:read".into()],
        )
        .await?;
    let writer = app.authenticate(&writer_token).await?;
    let reader = app.authenticate(&reader_token).await?;
    let human = Actor::Human(owner.clone());

    // Only MCP connections with assets:write can create upload tickets.
    assert!(
        app.create_asset_upload(
            &human, &space.id, "shot.png", None
        )
        .await
        .is_err()
    );
    assert!(
        app.create_asset_upload(
            &reader, &space.id, "shot.png", None
        )
        .await
        .is_err()
    );
    assert!(
        app.create_asset_upload(
            &writer,
            &space.id,
            "shot.png",
            Some(0)
        )
        .await
        .is_err()
    );
    assert!(
        app.create_asset_upload(
            &writer,
            &space.id,
            "shot.png",
            Some((mind_application::MAX_UPLOAD + 1) as u64),
        )
        .await
        .is_err()
    );

    let png = bytes::Bytes::from_static(b"\x89PNG\r\n\x1a\nfake-png-bytes");
    let ticket = app
        .create_asset_upload(
            &writer,
            &space.id,
            "shot.png",
            Some(png.len() as u64),
        )
        .await?;

    // Asset does not exist until bytes are uploaded.
    assert!(
        app.download(&writer, &ticket.asset_id)
            .await
            .is_err()
    );

    // Empty body is rejected without consuming the ticket.
    assert!(
        app.complete_asset_upload(
            &ticket.token,
            bytes::Bytes::new()
        )
        .await
        .is_err()
    );

    let uploaded = app
        .complete_asset_upload(&ticket.token, png.clone())
        .await?;

    assert_eq!(uploaded.id, ticket.asset_id);
    assert_eq!(
        uploaded.media_type,
        "image/png"
    );
    assert_eq!(uploaded.name, "shot.png");
    assert_eq!(
        uploaded.size,
        png.len() as i64
    );

    let (_, stored) = app.download(&writer, &uploaded.id).await?;
    assert_eq!(stored, png);

    // Tickets are single-use.
    assert!(
        app.complete_asset_upload(&ticket.token, png.clone())
            .await
            .is_err()
    );

    // Revoking the MCP connection invalidates pending tickets.
    let pending = app
        .create_asset_upload(
            &writer,
            &space.id,
            "later.png",
            None,
        )
        .await?;

    app.revoke_connection(
        &owner,
        writer.connection_id().unwrap(),
    )
    .await?;

    assert!(
        app.complete_asset_upload(&pending.token, png)
            .await
            .is_err()
    );

    Ok(())
}

#[test]
fn detect_media_from_content_and_keep_active_documents_as_downloads() {
    use mind_application::media_type;

    assert_eq!(
        media_type(b"\0\0\0\x18ftypisom\0\0\0\0isommp42"),
        "video/mp4"
    );
    assert_eq!(
        media_type(b"RIFF\x24\0\0\0WAVEfmt "),
        "audio/wav"
    );
    assert_eq!(
        media_type(b"fLaC\0\0\0\0"),
        "audio/flac"
    );
    assert_eq!(
        media_type(b"<svg onload='alert(1)'/>"),
        "application/octet-stream"
    );
}
