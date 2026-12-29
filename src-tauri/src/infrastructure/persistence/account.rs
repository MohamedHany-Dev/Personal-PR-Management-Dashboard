//! The connected GitHub account. Its token is in the credential store, not here.

use chrono::{DateTime, Utc};
use rusqlite::{Connection, OptionalExtension, params};

use super::Timestamp;
use crate::domain::error::Result;
use crate::infrastructure::github::GitHubUser;

pub struct Account {
    pub login: String,
    pub name: Option<String>,
    pub is_token_rejected: bool,
}

pub fn load(c: &Connection) -> Result<Option<Account>> {
    let account = c.query_row("SELECT login, name, is_token_rejected FROM github_account", [], |row| {
        Ok(Account {
            login: row.get(0)?,
            name: row.get(1)?,
            is_token_rejected: row.get(2)?,
        })
    });
    Ok(account.optional()?)
}

pub fn save(c: &Connection, user: &GitHubUser, now: DateTime<Utc>) -> Result<()> {
    c.execute(
        "INSERT OR REPLACE INTO github_account (id, github_id, login, name, is_token_rejected, connected_at)
         VALUES (1, ?1, ?2, ?3, 0, ?4)",
        params![user.id, user.login, user.name, Timestamp(now)],
    )?;
    Ok(())
}

pub fn set_token_rejected(c: &Connection, is_rejected: bool) -> Result<()> {
    c.execute("UPDATE github_account SET is_token_rejected = ?1", [is_rejected])?;
    Ok(())
}

pub fn clear(c: &Connection) -> Result<()> {
    c.execute("DELETE FROM github_account", [])?;
    Ok(())
}
