use serde::Serialize;

use crate::{Error, Result, User};

pub const SCOPES: [&str; 3] = ["knowledge:read", "knowledge:write", "assets:write"];

pub fn check_scopes(scopes: &[String]) -> Result<()> {
    if !scopes.iter().any(|scope| scope == SCOPES[0])
        || scopes
            .iter()
            .any(|scope| !SCOPES.contains(&scope.as_str()))
        || scopes.len() > SCOPES.len()
    {
        return Err(Error::Invalid(
            "Invalid MCP permissions",
        ));
    }

    Ok(())
}

#[derive(Clone, Debug, Serialize)]
pub struct McpConnection {
    pub id: String,
    pub user: User,
    pub account_access: bool,
    pub workspace_id: String,
    pub name: String,
    pub scopes: Vec<String>,
    pub created_at: i64,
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
