mod common;

use common::{identity, invite, setup};
use mind_domain::{Error, Result, Role};

async fn contract(url: &str) -> Result<()> {
    let (app, owner) = setup(url).await?;
    let personal = app.workspaces(&owner).await?.remove(0);

    assert!(personal.personal);
    assert!(
        app.manage_organization(&owner, &personal.id, None)
            .await
            .is_err()
    );

    let org = app
        .create_organization(&owner, "Studio")
        .await?;
    let login = identity("Editor");
    let other = identity("Guest");

    assert!(matches!(
        app.sign_in(&login, "", "Browser").await,
        Err(Error::InvitationRequired)
    ));

    let invitation = invite(
        &app,
        &owner,
        &org.id,
        &login,
        Role::Editor,
    )
    .await?;

    assert!(matches!(
        app.sign_in(&other, &invitation, "").await,
        Err(Error::InvalidInvitation)
    ));

    let (token, home) = app
        .sign_in(&login, &invitation, "Chrome")
        .await?;

    assert_eq!(home, Some(org.home));
    assert!(matches!(
        app.sign_in(&login, &invitation, "").await,
        Err(Error::InvalidInvitation)
    ));

    let session = app.session(&token).await?;
    let editor = &session.user;

    assert_eq!(
        app.workspaces(editor).await?.len(),
        2
    );
    assert!(app.members(editor, &personal.id).await.is_err());
    assert!(
        app.invite(
            editor,
            &org.id,
            &other.email,
            Role::Editor
        )
        .await
        .is_err()
    );

    let (second, _) = app.sign_in(&login, "", "Firefox").await?;

    assert_eq!(
        app.session(&second).await?.user.id,
        editor.id
    );
    assert_eq!(
        app.sessions(editor).await?.len(),
        2
    );

    app.revoke_session(editor, &session.id).await?;

    assert!(app.session(&token).await.is_err());
    assert!(app.session(&second).await.is_ok());

    let updated = mind_domain::VerifiedIdentity {
        email: other.email.clone(),
        ..login.clone()
    };
    let (fresh, _) = app.sign_in(&updated, "", "Chrome").await?;

    assert_eq!(
        app.session(&fresh).await?.user.id,
        editor.id
    );
    assert_eq!(
        app.session(&second).await?.user.email,
        updated.email,
    );

    let collision = mind_domain::VerifiedIdentity {
        email: owner.email.clone(),
        ..updated.clone()
    };

    assert!(matches!(
        app.sign_in(&collision, "", "Chrome").await,
        Err(Error::Conflict(_))
    ));
    assert_eq!(
        app.session(&fresh).await?.user.email,
        updated.email,
    );

    app.change_member(
        &owner,
        &org.id,
        &editor.id,
        Some(Role::Owner),
    )
    .await?;

    assert_eq!(
        app.workspaces(&owner).await?[1].role,
        Role::Admin
    );
    assert!(
        app.manage_organization(&owner, &org.id, None)
            .await
            .is_err()
    );
    assert!(
        app.change_member(
            &owner, &org.id, &editor.id, None
        )
        .await
        .is_err()
    );

    app.change_member(
        editor, &org.id, &owner.id, None,
    )
    .await?;

    assert_eq!(
        app.workspaces(&owner).await?.len(),
        1
    );
    assert!(app.members(&owner, &org.id).await.is_err());

    app.manage_organization(editor, &org.id, None)
        .await?;

    assert_eq!(
        app.workspaces(editor).await?.len(),
        1
    );

    Ok(())
}

#[tokio::test]
async fn sqlite_accounts() -> Result<()> {
    contract("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_accounts() -> Result<()> {
    contract(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}
