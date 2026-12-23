use axum::{
    Extension, Form,
    extract::{Query, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Redirect, Response},
};
use axum_extra::extract::{
    CookieJar,
    cookie::{Cookie, SameSite},
};
use mind_domain::{Error, Provider, Session, VerifiedIdentity, check_id, digest, email};
use serde::Deserialize;

use crate::{HttpError, Web};

pub(crate) const SESSION: &str = "mind_session";
const HOST_SESSION: &str = "__Host-mind_session";
const STATE: &str = "mind_oauth_state";
const HOST_STATE: &str = "__Host-mind_oauth_state";

fn secure(web: &Web) -> bool {
    web.app.settings.origin.starts_with("https://")
}

fn session_name(web: &Web) -> &'static str {
    if secure(web) { HOST_SESSION } else { SESSION }
}

fn state_name(web: &Web) -> &'static str {
    if secure(web) { HOST_STATE } else { STATE }
}

pub(crate) fn session_token(web: &Web, jar: &CookieJar) -> Option<String> {
    if secure(web)
        && let Some(cookie) = jar.get(HOST_SESSION)
    {
        return Some(cookie.value().to_owned());
    }

    jar.get(SESSION)
        .map(|cookie| cookie.value().to_owned())
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub(crate) struct SignIn {
    email: String,
    name: String,
    invitation: String,
    return_to: String,
}

impl SignIn {
    fn invitation_hash(&self) -> String {
        if self.invitation.is_empty() {
            return String::new();
        }

        digest(&self.invitation)
    }

    fn destination(&self) -> String {
        let path = &self.return_to;

        if let Some(target) = path.strip_prefix("/b/") {
            let (board, item) = target
                .split_once("?item=")
                .unwrap_or((target, ""));

            if check_id(board).is_ok() {
                if check_id(item).is_ok() {
                    return format!("/b/{board}?item={item}");
                }

                return format!("/b/{board}");
            }
        }

        if path == "/admin" {
            return "/admin".into();
        }

        if path.starts_with("/connect/authorize?")
            && path.is_ascii()
            && !path.chars().any(|c| c.is_control() || c == ' ')
        {
            return path.clone();
        }

        "/".into()
    }
}

#[derive(Deserialize)]
pub(crate) struct Callback {
    state: String,
    code: Option<String>,
}

fn cookie(web: &Web, name: &'static str, token: String) -> Cookie<'static> {
    Cookie::build((name, token))
        .http_only(true)
        .secure(secure(web))
        .same_site(SameSite::Lax)
        .path("/")
        .build()
}

fn device(headers: &HeaderMap) -> &str {
    headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("Browser")
}

async fn finish(
    web: &Web,
    jar: CookieJar,
    login: VerifiedIdentity,
    invitation_hash: &str,
    return_to: &str,
    headers: &HeaderMap,
) -> Result<Response, HttpError> {
    let result = web
        .app
        .sign_in(
            &login,
            invitation_hash,
            device(headers),
        )
        .await;

    let (token, home) = match result {
        Ok(result) => result,
        Err(Error::InvalidInvitation) => return Ok(failed("invalid_invite")),
        Err(Error::InvitationRequired) => return Ok(failed("invite_required")),
        Err(Error::Conflict(_)) => return Ok(failed("linked")),
        Err(error) => return Err(error.into()),
    };

    let destination = home.map_or_else(
        || return_to.to_owned(),
        |id| format!("/b/{id}"),
    );
    let jar = jar.add(cookie(
        web,
        session_name(web),
        token,
    ));

    Ok((
        jar,
        Redirect::to(&destination),
    )
        .into_response())
}

fn failed(reason: &str) -> Response {
    Redirect::to(&format!(
        "/?auth_error={reason}"
    ))
    .into_response()
}

pub(crate) async fn google(
    State(web): State<Web>,
    jar: CookieJar,
    Query(input): Query<SignIn>,
) -> Result<Response, HttpError> {
    let google = web.google.as_ref().ok_or(Error::NotFound)?;
    let (location, challenge) = google.start(
        input.invitation_hash(),
        input.destination(),
    );

    web.app.save_challenge(&challenge).await?;

    let jar = jar.add(cookie(
        &web,
        state_name(&web),
        challenge.state,
    ));

    Ok((jar, Redirect::to(&location)).into_response())
}

pub(crate) async fn callback(
    State(web): State<Web>,
    jar: CookieJar,
    headers: HeaderMap,
    Query(input): Query<Callback>,
) -> Result<Response, HttpError> {
    let google = web.google.as_ref().ok_or(Error::NotFound)?;

    let state_cookie = state_name(&web);

    if jar.get(state_cookie).map(Cookie::value) != Some(&input.state) {
        return Ok(failed("expired"));
    }

    let challenge = match web.app.consume_challenge(&input.state).await {
        Ok(challenge) => challenge,
        Err(Error::Unauthenticated) => return Ok(failed("expired")),
        Err(error) => return Err(error.into()),
    };
    let Some(code) = input.code else {
        return Ok(failed("cancelled"));
    };
    let identity = match google.verify(code, &challenge).await {
        Ok(identity) => identity,
        Err(Error::Unauthenticated) => return Ok(failed("unverified")),
        Err(error) => return Err(error.into()),
    };

    finish(
        &web,
        jar.remove(cookie(
            &web,
            state_cookie,
            String::new(),
        )),
        identity,
        &challenge.invitation,
        &challenge.return_to,
        &headers,
    )
    .await
}

pub(crate) async fn local(
    State(web): State<Web>,
    jar: CookieJar,
    headers: HeaderMap,
    Form(input): Form<SignIn>,
) -> Result<Response, HttpError> {
    if !web.app.settings.local {
        return Err(Error::NotFound.into());
    }

    let email = email(&input.email)?;
    let identity = VerifiedIdentity {
        provider: Provider::Local,
        issuer: "mind:local".into(),
        subject: email.clone(),
        name: input.name.clone(),
        email,
    };

    finish(
        &web,
        jar,
        identity,
        &input.invitation_hash(),
        &input.destination(),
        &headers,
    )
    .await
}

pub(crate) async fn logout(
    State(web): State<Web>,
    jar: CookieJar,
    session: Option<Extension<Session>>,
) -> Result<Response, HttpError> {
    if let Some(Extension(session)) = session {
        web.app
            .revoke_session(&session.user, &session.id)
            .await?;
    }

    let mut jar = jar.remove(cookie(
        &web,
        SESSION,
        String::new(),
    ));

    if secure(&web) {
        jar = jar.remove(cookie(
            &web,
            HOST_SESSION,
            String::new(),
        ));
    }

    Ok((jar, Redirect::to("/")).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn return_only_to_known_routes() {
        let board = mind_domain::id();
        let item = mind_domain::id();
        let target = format!("/b/{board}?item={item}");
        let login = |path: &str| {
            SignIn {
                return_to: path.to_owned(),
                ..Default::default()
            }
            .destination()
        };

        assert_eq!(login(&target), target);
        assert_eq!(login("/admin"), "/admin");
        assert_eq!(
            login("/connect/authorize?x=1"),
            "/connect/authorize?x=1"
        );

        for path in [
            "//example.org",
            "/b/../other",
            "/b/example.org",
            "/connect/authorize?\r\n",
        ] {
            assert_eq!(login(path), "/");
        }
    }
}
