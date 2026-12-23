#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("Sign in to continue")]
    Unauthenticated,
    #[error("Access denied")]
    Forbidden,
    #[error("An invitation for this email is required")]
    InvitationRequired,
    #[error("The invitation is invalid, expired or for another email")]
    InvalidInvitation,
    #[error("This resource is unavailable")]
    NotFound,
    #[error("{0}")]
    Invalid(&'static str),
    #[error("{0}")]
    Validation(String),
    #[error("{0}")]
    Conflict(&'static str),
    #[error("The operation could not be completed")]
    Internal(#[source] Box<dyn std::error::Error + Send + Sync>),
}

impl Error {
    pub fn validation(message: impl Into<String>) -> Self {
        Self::Validation(message.into())
    }

    pub fn internal(error: impl std::error::Error + Send + Sync + 'static) -> Self {
        Self::Internal(Box::new(error))
    }
}

pub type Result<T> = std::result::Result<T, Error>;
