use std::{env, net::SocketAddr, path::PathBuf};

use anyhow::{Context, Result, bail, ensure};
use mind_application::Settings;
use mind_domain::email;
use mind_http::Google;
use url::{Host, Url};

pub struct Config {
    pub bind: SocketAddr,
    pub database: String,
    pub web_root: PathBuf,
    pub settings: Settings,
    pub google: Option<Google>,
}

fn read(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .filter(|value| !value.is_empty())
}

fn enabled(key: &str) -> Result<bool> {
    match read(key).as_deref() {
        Some("true" | "1") => Ok(true),
        Some("false" | "0") | None => Ok(false),
        _ => bail!("{key} must be true or false"),
    }
}

fn origin_policy(
    bind: SocketAddr,
    origin: &Url,
    local: bool,
    production: bool,
) -> Result<()> {
    ensure!(
        origin.origin().ascii_serialization() == origin.as_str().trim_end_matches('/')
            && matches!(
                origin.scheme(),
                "http" | "https"
            ),
        "MIND_ORIGIN must be an HTTP(S) origin without a path"
    );

    let loopback = match origin.host() {
        Some(Host::Ipv4(address)) => address.is_loopback(),
        Some(Host::Ipv6(address)) => address.is_loopback(),
        Some(Host::Domain("localhost")) => true,
        _ => false,
    };

    if local {
        ensure!(
            !production && bind.ip().is_loopback() && loopback,
            "Local accounts require a loopback listener and origin in development"
        );
    }

    if production || !loopback {
        ensure!(
            origin.scheme() == "https",
            "A public deployment requires HTTPS"
        );
    }

    Ok(())
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let production = match read("MIND_ENV").as_deref() {
            Some("production") => true,
            Some("development") | None => false,
            _ => bail!("MIND_ENV must be development or production"),
        };
        let bind = read("MIND_BIND")
            .unwrap_or_else(|| "127.0.0.1:8080".into())
            .parse()
            .context("Invalid MIND_BIND")?;
        let origin =
            Url::parse(&read("MIND_ORIGIN").unwrap_or_else(|| format!("http://{bind}")))?;
        let local = enabled("MIND_LOCAL_AUTH")?;

        origin_policy(
            bind, &origin, local, production,
        )?;

        let origin = origin.origin().ascii_serialization();
        let google = match (
            read("GOOGLE_CLIENT_ID"),
            read("GOOGLE_CLIENT_SECRET"),
        ) {
            (Some(id), Some(secret)) => Some(Google::new(
                &origin, id, secret,
            )?),
            (None, None) if local => None,
            _ => bail!(
                "Configure Google OAuth or explicitly opt in to MIND_LOCAL_AUTH on loopback"
            ),
        };
        let open = enabled("MIND_OPEN_REGISTRATION")?;
        let operators = read("MIND_OPERATORS")
            .unwrap_or_else(|| {
                if local {
                    "dev@mind.local".into()
                } else {
                    String::new()
                }
            })
            .split(',')
            .filter(|value| !value.trim().is_empty())
            .map(email)
            .collect::<mind_domain::Result<Vec<_>>>()?;

        ensure!(
            open || !operators.is_empty(),
            "Invite-only mode requires MIND_OPERATORS"
        );

        let database =
            read("DATABASE_URL").unwrap_or_else(|| "sqlite://mind.sqlite?mode=rwc".into());

        if production {
            ensure!(
                database.starts_with("postgres://")
                    || database.starts_with("postgresql://"),
                "Production requires a PostgreSQL DATABASE_URL"
            );
        }

        Ok(Self {
            bind,
            database,
            web_root: read("MIND_WEB_ROOT")
                .unwrap_or_else(|| "../frontend/dist".into())
                .into(),
            settings: Settings {
                origin,
                google: google.is_some(),
                local,
                open,
                operators,
            },
            google,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_development_loopback_can_enable_local_accounts() {
        let bind = "127.0.0.1:8080".parse().unwrap();
        let exposed = "0.0.0.0:8080".parse().unwrap();
        let local = Url::parse("http://localhost:5173").unwrap();
        let external = Url::parse("https://mind.example.org").unwrap();

        assert!(origin_policy(bind, &local, true, false).is_ok());
        assert!(origin_policy(bind, &external, false, true).is_ok());
        assert!(origin_policy(bind, &external, true, false).is_err());
        assert!(origin_policy(exposed, &local, true, false).is_err());
        assert!(origin_policy(bind, &local, true, true).is_err());
    }
}
