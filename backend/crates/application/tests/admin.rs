mod common;

use common::{identity, invite, setup};
use mind_domain::{
    Actor, Changes, Content, Error, NewItem, Placement, Result, Role, WorkspaceQuotas, id,
};

fn note_change(board_id: &str) -> Changes {
    let item = id();

    Changes {
        board_id: board_id.to_owned(),
        operation_id: id(),
        create: vec![NewItem {
            master: None,
            markdown: None,
            id: item.clone(),
            kind: "note".into(),
            collection_item_ids: Vec::new(),
            content: Content {
                title: "Card".into(),
                ..Default::default()
            },
            asset_id: String::new(),
        }],
        place: vec![Placement {
            id: id(),
            item_id: item,
            x: 0.,
            y: 0.,
            width: 200.,
            height: 120.,
            layer: 0,
            auto_height: false,
            group_id: String::new(),
            collection_layout: String::new(),
            collection_view: None,
            tab_id: String::new(),
            tabs: vec![],
        }],
        ..Default::default()
    }
}

async fn contract(url: &str) -> Result<()> {
    let (app, operator) = setup(url).await?;
    let org = app
        .create_organization(&operator, "Studio")
        .await?;
    let editor_login = identity("Editor");
    let hash = invite(
        &app,
        &operator,
        &org.id,
        &editor_login,
        Role::Editor,
    )
    .await?;
    let (token, _) = app
        .sign_in(
            &editor_login,
            &hash,
            "Editor browser",
        )
        .await?;
    let editor = app.session(&token).await?.user;

    assert!(app.is_operator(&operator));
    assert!(!app.is_operator(&editor));

    // Non-operators cannot access the admin overview or modify quotas.
    assert!(matches!(
        app.admin_overview(&editor).await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        app.set_workspace_quotas(
            &editor,
            &org.id,
            WorkspaceQuotas::default()
        )
        .await,
        Err(Error::Forbidden)
    ));

    // Invalid quotas are rejected.
    for invalid in [
        WorkspaceQuotas {
            storage_bytes: Some(-1),
            ..Default::default()
        },
        WorkspaceQuotas {
            member_limit: Some(0),
            ..Default::default()
        },
        WorkspaceQuotas {
            item_limit: Some(0),
            ..Default::default()
        },
    ] {
        assert!(matches!(
            app.set_workspace_quotas(&operator, &org.id, invalid)
                .await,
            Err(Error::Invalid(_))
        ));
    }

    // Apply storage, member, and item limits to the organization.
    let updated = app
        .set_workspace_quotas(
            &operator,
            &org.id,
            WorkspaceQuotas {
                storage_bytes: Some(10),
                member_limit: Some(2),
                item_limit: Some(2),
            },
        )
        .await?;

    assert_eq!(updated.member_count, 2);
    assert_eq!(updated.item_count, 1);
    assert_eq!(
        updated.quotas.storage_bytes,
        Some(10)
    );
    assert_eq!(
        updated.quotas.member_limit,
        Some(2)
    );
    assert_eq!(
        updated.quotas.item_limit,
        Some(2)
    );

    let actor = Actor::Human(operator.clone());

    // Storage quota enforcement: 6 bytes succeeds, another 6 exceeds 10 bytes.
    app.upload(
        &actor,
        &org.id,
        "a.txt",
        "123456".into(),
    )
    .await?;
    assert!(matches!(
        app.upload(
            &actor,
            &org.id,
            "b.txt",
            "123456".into()
        )
        .await,
        Err(Error::Invalid(_))
    ));

    // Member limit enforcement: already at 2 members, cannot invite a 3rd.
    let extra = identity("Third");
    assert!(matches!(
        app.invite(
            &operator,
            &org.id,
            &extra.email,
            Role::Viewer
        )
        .await,
        Err(Error::Invalid(_))
    ));

    // Item limit enforcement: home board = 1 item, 1st card = 2nd item, 2nd card rejected.
    app.apply(&actor, note_change(&org.home))
        .await?;
    assert!(matches!(
        app.apply(&actor, note_change(&org.home)).await,
        Err(Error::Invalid(_))
    ));

    // Overview reflects live usage.
    let overview = app.admin_overview(&operator).await?;
    let org_row = overview
        .workspaces
        .iter()
        .find(|space| space.id == org.id)
        .unwrap();

    assert_eq!(org_row.storage_used_bytes, 6);
    assert_eq!(org_row.member_count, 2);
    assert_eq!(org_row.item_count, 2);
    assert!(overview.total_users >= 2);
    assert!(
        overview
            .users
            .iter()
            .any(|user| user.id == operator.id)
    );
    assert!(
        overview
            .users
            .iter()
            .any(|user| user.id == editor.id)
    );

    if url == "sqlite::memory:" {
        assert_eq!(overview.total_users, 2);
        assert_eq!(overview.users.len(), 2);
    }

    // Operator cannot self-demote or leave zero operators.
    assert!(matches!(
        app.set_operator(&operator, &operator.id, false)
            .await,
        Err(Error::Invalid(_))
    ));

    // Promote editor to DB-backed operator; they immediately gain admin access.
    let promoted = app
        .set_operator(&operator, &editor.id, true)
        .await?;
    assert!(promoted.operator);
    assert!(app.session(&token).await?.user.operator);
    assert!(app.admin_overview(&editor).await.is_ok());

    // Promoted operator can revoke the seed operator, and bootstrap won't re-promote while another operator exists.
    app.set_operator(&editor, &operator.id, false)
        .await?;
    app.bootstrap_operators().await?;
    assert!(matches!(
        app.admin_overview(&operator).await,
        Err(Error::Forbidden)
    ));

    // Re-grant operator to original user and revoke editor.
    app.set_operator(&editor, &operator.id, true)
        .await?;
    app.set_operator(&operator, &editor.id, false)
        .await?;
    assert!(matches!(
        app.admin_overview(&editor).await,
        Err(Error::Forbidden)
    ));

    // Raising/clearing quotas unlocks uploads, invites, and item creation.
    app.set_workspace_quotas(
        &operator,
        &org.id,
        WorkspaceQuotas::default(),
    )
    .await?;
    app.upload(
        &actor,
        &org.id,
        "b.txt",
        "123456".into(),
    )
    .await?;
    app.invite(
        &operator,
        &org.id,
        &extra.email,
        Role::Viewer,
    )
    .await?;
    app.apply(&actor, note_change(&org.home))
        .await?;

    Ok(())
}

#[tokio::test]
async fn sqlite_admin_quotas() -> Result<()> {
    contract("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_admin_quotas() -> Result<()> {
    contract(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}
