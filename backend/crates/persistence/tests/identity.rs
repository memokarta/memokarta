use mind_domain::{Error, Provider, VerifiedIdentity, id, secret};
use mind_persistence::Database;

async fn identity_contract(url: &str) {
    let db = Database::connect(url).await.unwrap();
    let mut store = db.begin().await.unwrap();

    let identity = VerifiedIdentity {
        provider: Provider::Google,
        issuer: "https://accounts.google.com".into(),
        subject: id(),
        email: format!("{}@example.org", id()),
        name: "One".into(),
    };

    let account = identity.account().unwrap();

    store.create_user(&account).await.unwrap();

    let link = store
        .link_identity(&account, &identity)
        .await
        .unwrap();
    let token = secret();

    assert_ne!(link, account.id);
    store
        .create_session(
            &account,
            &link,
            &token,
            "Test browser",
        )
        .await
        .unwrap();
    store.commit().await.unwrap();

    let mut store = db.begin().await.unwrap();
    let changed = VerifiedIdentity {
        email: "changed@example.net".into(),
        ..identity.clone()
    };
    let (_, found) = store.identity(&changed).await.unwrap().unwrap();

    assert_eq!(found.id, account.id);
    assert_eq!(
        store
            .session(&token, false)
            .await
            .unwrap()
            .user
            .id,
        account.id
    );

    let different_subject = VerifiedIdentity { subject: id(), ..identity };

    assert!(
        store
            .identity(&different_subject)
            .await
            .unwrap()
            .is_none()
    );
    assert!(matches!(
        store
            .link_identity(&account, &different_subject)
            .await,
        Err(Error::Conflict(_))
    ));
}

#[tokio::test]
async fn sqlite_identity() {
    identity_contract("sqlite::memory:").await;
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_identity() {
    identity_contract(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await;
}
