use mind_application::{App, Settings};
use mind_domain::{Provider, Result, Role, User, VerifiedIdentity, digest, id};
use mind_persistence::Database;

pub fn identity(name: &str) -> VerifiedIdentity {
    VerifiedIdentity {
        provider: Provider::Google,
        issuer: "https://accounts.google.com".into(),
        subject: id(),
        email: format!("{}@example.org", id()),
        name: name.into(),
    }
}

pub async fn setup(url: &str) -> Result<(App, User)> {
    let owner = identity("Owner");
    let app = App::new(
        Database::connect(url).await?,
        Settings {
            origin: "http://127.0.0.1:8080".into(),
            local: false,
            open: false,
            google: true,
            operators: vec![owner.email.clone()],
        },
        mind_persistence::Blobs::memory(),
    );
    let (token, _) = app
        .sign_in(&owner, "", "Owner's browser")
        .await?;

    Ok((
        app.clone(),
        app.session(&token).await?.user,
    ))
}

pub async fn invite(
    app: &App,
    owner: &User,
    workspace: &str,
    login: &VerifiedIdentity,
    role: Role,
) -> Result<String> {
    let link = app
        .invite(
            owner,
            workspace,
            &login.email.to_uppercase(),
            role,
        )
        .await?;

    Ok(digest(
        link.rsplit('/').next().unwrap(),
    ))
}
