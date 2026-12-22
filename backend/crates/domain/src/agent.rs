use serde::{Deserialize, Serialize};

use crate::{Error, Result, User};

pub const SCOPES: [&str; 5] = [
    "knowledge:read",
    "knowledge:write",
    "assets:write",
    "requests:manage",
    "automations:manage",
];

pub fn check_scopes(scopes: &[String]) -> Result<()> {
    if !scopes.iter().any(|scope| scope == SCOPES[0])
        || scopes
            .iter()
            .any(|scope| !SCOPES.contains(&scope.as_str()))
        || scopes.len() > SCOPES.len()
    {
        return Err(Error::Invalid(
            "Invalid agent permissions",
        ));
    }

    Ok(())
}

#[derive(Clone, Debug, Serialize)]
pub struct AgentIdentity {
    pub id: String,
    pub user: User,
    pub workspace_id: String,
    pub name: String,
    pub scopes: Vec<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Selection {
    pub placements: Vec<String>,
    pub excerpt: String,
    pub screenshot_id: String,
    pub version: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Work {
    pub id: String,
    pub board_id: String,
    pub instruction: String,
    pub status: String,
    pub result: String,
    pub created_at: i64,
    pub selection: Selection,
    pub agent_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rule {
    pub id: String,
    pub kind: String,
    pub instruction: String,
    pub agent_id: String,
    pub group_id: String,
    pub trigger_source: String,
}

pub struct OAuthClient {
    pub id: String,
    pub name: String,
    pub redirects: Vec<String>,
}

pub struct Authorization {
    pub client_id: String,
    pub redirect_uri: String,
    pub challenge: String,
    pub workspace_id: String,
    pub scopes: Vec<String>,
}

pub struct Approval {
    pub user: User,
    pub client: OAuthClient,
    pub authorization: Authorization,
}

#[derive(Debug, Clone)]
pub struct Occurrence {
    pub sequence: i64,
    pub request: Work,
}

pub struct EventQuery {
    pub board_id: String,
    pub since: Option<i64>,
    pub max_age: i64,
    pub limit: i64,
}

pub enum Transition {
    Claim,
    Resolve(String),
    Cancel,
}
