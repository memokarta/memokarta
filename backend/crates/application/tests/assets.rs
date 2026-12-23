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
