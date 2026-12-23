use serde::{Deserialize, Serialize};

use crate::{Error, McpConnection, Result, label};

#[derive(Clone, Debug, Serialize)]
pub struct User {
    pub id: String,
    pub name: String,
    pub email: String,
    pub operator: bool,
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

        Ok(User {
            id: crate::id(),
            name,
            email,
            operator: false,
        })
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

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct WorkspaceQuotas {
    pub storage_bytes: Option<i64>,
    pub member_limit: Option<u32>,
    pub item_limit: Option<u32>,
}

const MAX_STORAGE_QUOTA: i64 = 100 * 1024 * 1024 * 1024 * 1024;

impl WorkspaceQuotas {
    pub fn validate(&self) -> Result<()> {
        if self
            .storage_bytes
            .is_some_and(|bytes| !(0..=MAX_STORAGE_QUOTA).contains(&bytes))
        {
            return Err(Error::Invalid(
                "Invalid storage quota",
            ));
        }

        if self.member_limit == Some(0) || self.item_limit == Some(0) {
            return Err(Error::Invalid(
                "Limits must be at least 1",
            ));
        }

        Ok(())
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkspaceSummary {
    pub id: String,
    pub name: String,
    pub personal: bool,
    pub owner_name: String,
    pub owner_email: String,
    pub created_at: i64,
    pub storage_used_bytes: i64,
    pub member_count: u32,
    pub item_count: u32,
    pub quotas: WorkspaceQuotas,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUser {
    pub id: String,
    pub name: String,
    pub email: String,
    pub operator: bool,
    pub created_at: i64,
    pub workspace_count: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminOverview {
    pub total_users: u32,
    pub default_storage_quota_bytes: i64,
    pub workspaces: Vec<WorkspaceSummary>,
    pub users: Vec<AdminUser>,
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
