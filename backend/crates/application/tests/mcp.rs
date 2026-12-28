mod common;

use common::{identity, invite, setup};
use mind_application::App;
use mind_domain::{
    Actor, Changes, Content, Error, NewItem, Placement, Result, Role, SCOPES, id,
};

async fn post(app: &App, actor: &Actor, board: &str) -> Result<String> {
    let item = id();
    let placement = id();
    let changes = Changes {
        board_id: board.to_string(),
        operation_id: id(),
        create: vec![NewItem {
            master: None,
            markdown: None,
            id: item.clone(),
            kind: "bookmark".into(),
            collection_item_ids: Vec::new(),
            content: Content {
                title: "Source".into(),
                url: "https://example.org".into(),
                ..Default::default()
            },
            asset_id: String::new(),
        }],
        place: vec![Placement {
            id: placement.clone(),
            item_id: item,
            x: 10.,
            y: 30.,
            width: 120.,
            height: 240.,
            layer: 0,
            auto_height: false,
            group_id: String::new(),
            collection_layout: String::new(),
            collection_view: None,
            tab_id: String::new(),
            tabs: vec![],
        }],
        ..Default::default()
    };

    app.apply(actor, changes).await?;

    Ok(placement)
}

async fn contract(url: &str) -> Result<()> {
    let (app, owner) = setup(url).await?;
    let personal = app.workspaces(&owner).await?.remove(0);
    let org = app
        .create_organization(&owner, "Studio")
        .await?;
    let login = identity("Member");
    let hash = invite(
        &app,
        &owner,
        &org.id,
        &login,
        Role::Editor,
    )
    .await?;
    let (session, _) = app.sign_in(&login, &hash, "Member").await?;
    let member = Actor::Human(app.session(&session).await?.user);
    let me = Actor::Human(owner.clone());
    let token = app
        .create_token(
            &owner,
            &org.id,
            "Research",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let read = app
        .create_token(
            &owner,
            &org.id,
            "Reader",
            vec!["knowledge:read".into()],
        )
        .await?;
    let connection = app.authenticate(&token).await?;
    let reader = app.authenticate(&read).await?;

    assert!(
        app.get_board(&connection, &personal.home)
            .await
            .is_err()
    );
    assert!(app.get_board(&reader, &org.home).await.is_ok());
    assert!(post(&app, &reader, &org.home).await.is_err());

    for scope in ["requests:manage", "automations:manage"] {
        let rejected = app
            .create_token(
                &owner,
                &org.id,
                "Invalid scope",
                vec!["knowledge:read".into(), scope.into()],
            )
            .await;

        assert!(matches!(
            rejected,
            Err(Error::Invalid(_))
        ));
    }

    post(&app, &connection, &org.home).await?;

    let place = post(&app, &member, &org.home).await?;
    let board = app.get_board(&me, &org.home).await?;
    let item = &board.layout.placements[&place].item_id;
    let resources = app.changed_resources(&token, item).await?;

    assert_eq!(resources.len(), 2);
    assert!(resources.contains(item) && resources.contains(&org.home));
    assert!(
        app.changed_resources(&token, &personal.home)
            .await?
            .is_empty()
    );

    app.revoke_connection(
        &owner,
        connection.connection_id().unwrap(),
    )
    .await?;

    assert!(app.authenticate(&token).await.is_err());
    assert!(
        app.changed_resources(&token, item)
            .await
            .is_err()
    );
    assert!(
        app.get_board(&connection, &org.home)
            .await
            .is_err()
    );

    assert!(app.get_board(&reader, &org.home).await.is_ok());

    Ok(())
}

#[tokio::test]
async fn sqlite_mcp_access() -> Result<()> {
    contract("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_mcp_access() -> Result<()> {
    contract(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}

async fn account_oauth(url: &str) -> Result<()> {
    let (app, owner) = setup(url).await?;
    let org = app
        .create_organization(&owner, "Studio")
        .await?;
    let login = identity("Member");
    let hash = invite(
        &app,
        &owner,
        &org.id,
        &login,
        Role::Editor,
    )
    .await?;
    let (session, _) = app.sign_in(&login, &hash, "Member").await?;
    let member = app.session(&session).await?.user;
    let personal = app.workspaces(&member).await?.remove(0);
    let client = mind_domain::OAuthClient {
        id: id(),
        name: "Client".into(),
        redirects: vec!["https://example.org/callback".into()],
    };
    app.register_client(&client).await?;

    let auth = mind_domain::Authorization {
        client_id: client.id.clone(),
        redirect_uri: client.redirects[0].clone(),
        challenge: id(),
        workspace_id: String::new(),
        scopes: vec!["knowledge:read".into()],
    };
    let code = app.approve(&member, &auth).await?;
    let pair = app
        .redeem(
            &code,
            &client.id,
            &auth.redirect_uri,
            &auth.challenge,
        )
        .await?;
    let refreshed = app.refresh(&pair.refresh, &client.id).await?;
    let reader = app.authenticate(&refreshed.access).await?;

    assert!(app.get_board(&reader, &org.home).await.is_ok());
    assert!(post(&app, &reader, &org.home).await.is_err());
    assert_eq!(
        app.connections(&member, "").await?.len(),
        1
    );

    app.change_member(
        &owner,
        &org.id,
        &member.id,
        Some(Role::Viewer),
    )
    .await?;

    assert!(app.get_board(&reader, &org.home).await.is_err());
    assert!(
        app.changed_resources(&refreshed.access, &org.home)
            .await?
            .is_empty()
    );
    assert!(
        app.get_board(&reader, &personal.home)
            .await
            .is_ok()
    );

    Ok(())
}

#[tokio::test]
async fn sqlite_account_oauth() -> Result<()> {
    account_oauth("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_account_oauth() -> Result<()> {
    account_oauth(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}
