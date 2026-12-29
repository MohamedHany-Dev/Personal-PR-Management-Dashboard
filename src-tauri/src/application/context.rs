use secrecy::SecretString;

use crate::domain::error::{AppError, ErrorKind, Result};
use crate::infrastructure::credentials::TokenStore;
use crate::infrastructure::github::GitHubClient;
use crate::infrastructure::persistence::database::Database;

/// The services every use case works with.
pub struct AppContext {
    pub db: Database,
    pub github: GitHubClient,
    pub tokens: Box<dyn TokenStore>,
}

impl AppContext {
    /// The token to talk to GitHub with.
    pub fn token(&self) -> Result<SecretString> {
        let missing = || AppError::new(ErrorKind::NotConnected, "Connect your GitHub account first.");
        self.tokens.load()?.ok_or_else(missing)
    }
}
