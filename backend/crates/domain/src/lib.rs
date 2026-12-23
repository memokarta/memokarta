mod account;
mod blocks;
mod board;
mod diff_migration;
mod error;
mod fields;
mod mcp;
mod notes;

pub use account::*;
pub use blocks::*;
pub use board::*;
pub use diff_migration::*;
pub use error::*;
pub use fields::*;
pub use mcp::*;
pub use notes::*;

use std::time::{SystemTime, UNIX_EPOCH};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub fn id() -> String {
    Uuid::new_v4().to_string()
}

pub fn check_id(value: &str) -> Result<()> {
    if Uuid::try_parse(value).is_err() {
        return Err(Error::Invalid(
            "Expected a UUID",
        ));
    }

    Ok(())
}

pub fn check_id_at(path: &str, value: &str) -> Result<()> {
    if Uuid::try_parse(value).is_err() {
        return Err(Error::validation(format!(
            "{path}: expected UUID, got {value:?}"
        )));
    }

    Ok(())
}

pub fn format_path(prefix: &str, field: &str) -> String {
    if prefix.is_empty() {
        field.to_owned()
    } else if field.is_empty() {
        prefix.to_owned()
    } else {
        format!("{prefix}.{field}")
    }
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock before Unix epoch")
        .as_millis() as i64
}

pub const DAY: i64 = 86_400_000;

pub fn secret() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>())
}

pub fn digest(value: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(
        value.as_bytes(),
    ))
}

pub fn label(value: &str) -> Result<String> {
    let value = value.trim();

    if value.is_empty()
        || value.chars().count() > 120
        || value.chars().any(char::is_control)
    {
        return Err(Error::Invalid(
            "Use a name between 1 and 120 characters",
        ));
    }

    Ok(value.to_owned())
}
