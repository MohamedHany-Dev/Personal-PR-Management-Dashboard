use std::fmt;

use chrono::{DateTime, Utc};
use serde::Serialize;

use super::error::{AppError, Result};

/// A repository's address on GitHub. Always holds names that are safe to put in a URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoRef {
    owner: String,
    name: String,
}

impl RepoRef {
    pub fn new(owner: impl Into<String>, name: impl Into<String>) -> Result<Self> {
        let (owner, name) = (owner.into(), name.into());
        if is_valid(&owner) && is_valid(&name) {
            Ok(Self { owner, name })
        } else {
            Err(AppError::validation("That is not a valid GitHub repository name."))
        }
    }

    pub fn owner(&self) -> &str {
        &self.owner
    }

    pub fn name(&self) -> &str {
        &self.name
    }
}

impl fmt::Display for RepoRef {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{}", self.owner, self.name)
    }
}

fn is_valid(part: &str) -> bool {
    (1..=100).contains(&part.len())
        && part != "."
        && part != ".."
        && part
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// A repository the connected account can see, whether or not it is monitored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessibleRepository {
    pub id: i64,
    pub owner: String,
    pub name: String,
    pub is_private: bool,
    pub is_archived: bool,
}

/// What GitHub lists for a token, and how much it says it left out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessibleRepositories {
    pub repositories: Vec<AccessibleRepository>,
    /// Organizations with single sign-on that the token is not authorized for.
    pub organizations_left_out: usize,
}

/// A repository the user chose to monitor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitoredRepository {
    pub id: i64,
    pub owner: String,
    pub name: String,
    pub is_private: bool,
    pub open_pull_requests: i64,
    /// Whether the pull requests that ended during the last weeks have been read.
    pub has_history: bool,
    pub last_success_at: Option<DateTime<Utc>>,
    /// Why the latest sync of this repository failed. Cleared by the next success.
    pub error: Option<AppError>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;

    #[test]
    fn accepts_names_github_allows() {
        for (owner, name) in [("acme", "api"), ("acme-inc", "web.app"), ("mona_corp", "_x-1")] {
            let repo = RepoRef::new(owner, name).unwrap();
            assert_eq!((repo.owner(), repo.name()), (owner, name));
        }
    }

    #[test]
    fn invalid_repository_names_are_refused() {
        let too_long = "a".repeat(101);
        for (owner, name) in [
            ("", "api"),
            ("acme", ""),
            ("acme", ".."),
            ("acme", "."),
            ("..", "x"),
            ("acme", "a/b"),
            ("acme", "a b"),
            ("acme", "a?b"),
            ("acme", "a%2fb"),
            ("acme", too_long.as_str()),
        ] {
            let error = RepoRef::new(owner, name).expect_err(&format!("{owner}/{name}"));
            assert_eq!(error.kind, ErrorKind::Validation);
        }
    }
}
