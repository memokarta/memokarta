use serde::{Deserialize, Serialize};

use crate::{Error, McpConnection, Result, label};

#[derive(Clone, Debug, Serialize)]
pub struct User {
    pub id: String,
    pub name: String,
    pub email: String,
}

#[derive(Clone, Debug)]
pub struct VerifiedIdentity {
    pub provider: Provider,
    pub issuer: String,
    pub subject: String,
    pub email: String,
    pub name: String,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Provider {
    Google,
    Local,
}

impl Provider {
    pub fn key(self) -> &'static str {
        match self {
            Self::Google => "google",
            Self::Local => "local",
        }
    }
}

pub fn email(value: &str) -> Result<String> {
    let normalized = value.trim().to_ascii_lowercase();

    if normalized.len() > 254 || garde::rules::email::parse_email(&normalized).is_err() {
        return Err(Error::Invalid(
            "Invalid email address",
        ));
    }

    Ok(normalized)
}

impl VerifiedIdentity {
    pub fn account(&self) -> Result<User> {
        let email = email(&self.email)?;
        let name = label(&self.name).unwrap_or_else(|_| email.clone());

        Ok(User { id: crate::id(), name, email })
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Session {
    pub id: String,
    pub user: User,
    pub device: String,
    pub created_at: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Owner,
    Admin,
    Editor,
    Viewer,
}

impl Role {
    pub fn parse(value: &str) -> Result<Self> {
        match value {
            "owner" => Ok(Self::Owner),
            "admin" => Ok(Self::Admin),
            "editor" => Ok(Self::Editor),
            "viewer" => Ok(Self::Viewer),
            _ => Err(Error::Invalid(
                "Invalid workspace role",
            )),
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Admin => "admin",
            Self::Editor => "editor",
            Self::Viewer => "viewer",
        }
    }

    pub fn can_edit(self) -> bool {
        self != Self::Viewer
    }

    pub fn manages(self) -> bool {
        matches!(
            self,
            Self::Owner | Self::Admin
        )
    }

    pub fn may_assign(self, other: Self) -> bool {
        self == Self::Owner || (self == Self::Admin && !other.manages())
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub home: String,
    pub personal: bool,
    pub role: Role,
}

#[derive(Debug, Clone, Serialize)]
pub struct Member {
    pub user: User,
    pub role: Role,
}

#[derive(Debug, Clone, Serialize)]
pub struct Invitation {
    pub id: String,
    pub workspace_id: String,
    pub email: String,
    pub role: Role,
    pub expires_at: i64,
}

#[derive(Clone, Debug)]
pub enum Actor {
    Human(User),
    Mcp(McpConnection),
}

impl Actor {
    pub fn user(&self) -> &User {
        match self {
            Self::Human(user) => user,
            Self::Mcp(connection) => &connection.user,
        }
    }

    pub fn connection_id(&self) -> Option<&str> {
        match self {
            Self::Human(_) => None,
            Self::Mcp(connection) => Some(&connection.id),
        }
    }

    pub fn attribution(&self) -> String {
        match self {
            Self::Human(user) => user.name.clone(),
            Self::Mcp(connection) => format!(
                "{} · {}",
                connection.name, connection.user.name
            ),
        }
    }
}

pub struct LoginChallenge {
    pub state: String,
    pub nonce: String,
    pub verifier: String,
    pub invitation: String,
    pub return_to: String,
}
