//! Monitored repositories and how their latest sync went.

use chrono::{DateTime, Utc};
use rusqlite::{Connection, params};
use serde::Deserialize;

use super::{Timestamp, enum_column};
use crate::domain::error::{AppError, ErrorKind, Result};
use crate::domain::repository::{MonitoredRepository, RepoRef};

/// A repository as the window names it when the user ticks its box.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositorySelection {
    pub id: i64,
    pub owner: String,
    pub name: String,
    pub is_private: bool,
}

/// What a sync needs to know about a monitored repository.
pub struct SyncTarget {
    pub id: i64,
    pub repo: RepoRef,
    /// What is there at the first sync was there before the user chose the repository.
    pub was_synced: bool,
    pub bookmark: Bookmark,
}

/// How far a repository has been read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Bookmark {
    /// Of the list of open pull requests.
    pub etag: Option<String>,
    /// Of the list of those that are no longer open.
    pub closed_etag: Option<String>,
    /// Every change to them up to this moment has been read. `None` before the first time.
    pub closed_read_to: Option<DateTime<Utc>>,
}

/// Deselecting hides a repository and keeps everything stored about it.
pub fn set_monitored(
    c: &Connection,
    selection: &[RepositorySelection],
    monitored: bool,
    now: DateTime<Utc>,
) -> Result<()> {
    for chosen in selection {
        let repo = RepoRef::new(&chosen.owner, &chosen.name)?;
        if monitored {
            c.execute(
                "INSERT INTO monitored_repositories (id, owner, name, is_private, is_enabled, added_at)
                 VALUES (?1, ?2, ?3, ?4, 1, ?5)
                 ON CONFLICT (id) DO UPDATE SET
                     owner = excluded.owner, name = excluded.name, is_private = excluded.is_private, is_enabled = 1",
                params![chosen.id, repo.owner(), repo.name(), chosen.is_private, Timestamp(now)],
            )?;
        } else {
            c.execute(
                "UPDATE monitored_repositories SET is_enabled = 0 WHERE id = ?1",
                [chosen.id],
            )?;
        }
    }
    Ok(())
}

pub fn list_monitored(c: &Connection) -> Result<Vec<MonitoredRepository>> {
    let mut statement = c.prepare(
        "SELECT r.id, r.owner, r.name, r.is_private, s.last_success_at, s.last_error_kind, s.last_error_message,
                s.closed_read_to IS NOT NULL AS has_history,
                (SELECT count(*) FROM pull_requests p WHERE p.repository_id = r.id AND p.state = 'open')
                    AS open_pull_requests
         FROM monitored_repositories r LEFT JOIN sync_state s ON s.repository_id = r.id
         WHERE r.is_enabled = 1
         ORDER BY r.full_name COLLATE NOCASE",
    )?;
    let rows = statement.query_map([], |row| {
        let error = match row.get::<_, Option<String>>("last_error_message")? {
            Some(message) => Some(AppError::new(
                enum_column(row, "last_error_kind", ErrorKind::from_text)?,
                message,
            )),
            None => None,
        };
        Ok(MonitoredRepository {
            id: row.get("id")?,
            owner: row.get("owner")?,
            name: row.get("name")?,
            is_private: row.get("is_private")?,
            open_pull_requests: row.get("open_pull_requests")?,
            has_history: row.get("has_history")?,
            last_success_at: row.get::<_, Option<Timestamp>>("last_success_at")?.map(|at| at.0),
            error,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn sync_targets(c: &Connection) -> Result<Vec<SyncTarget>> {
    let mut statement = c.prepare(
        "SELECT r.id, r.owner, r.name, s.last_success_at IS NOT NULL AS was_synced,
                s.etag, s.closed_etag, s.closed_read_to
         FROM monitored_repositories r LEFT JOIN sync_state s ON s.repository_id = r.id
         WHERE r.is_enabled = 1
         ORDER BY r.full_name COLLATE NOCASE",
    )?;
    let mut rows = statement.query([])?;
    let mut targets = Vec::new();
    while let Some(row) = rows.next()? {
        let repo = RepoRef::new(row.get::<_, String>("owner")?, row.get::<_, String>("name")?)?;
        targets.push(SyncTarget {
            id: row.get("id")?,
            repo,
            was_synced: row.get("was_synced")?,
            bookmark: Bookmark {
                etag: row.get("etag")?,
                closed_etag: row.get("closed_etag")?,
                closed_read_to: row.get::<_, Option<Timestamp>>("closed_read_to")?.map(|at| at.0),
            },
        });
    }
    Ok(targets)
}

/// The last time any monitored repository was brought up to date.
pub fn last_success_at(c: &Connection) -> Result<Option<DateTime<Utc>>> {
    let latest: Option<Timestamp> = c.query_row(
        "SELECT max(s.last_success_at)
         FROM sync_state s JOIN monitored_repositories r ON r.id = s.repository_id
         WHERE r.is_enabled = 1",
        [],
        |row| row.get(0),
    )?;
    Ok(latest.map(|at| at.0))
}

pub fn rename(c: &Connection, id: i64, repo: &RepoRef) -> Result<()> {
    c.execute(
        "UPDATE monitored_repositories SET owner = ?2, name = ?3 WHERE id = ?1",
        params![id, repo.owner(), repo.name()],
    )?;
    Ok(())
}

pub fn record_success(c: &Connection, id: i64, bookmark: &Bookmark, now: DateTime<Utc>) -> Result<()> {
    c.execute(
        "INSERT INTO sync_state (repository_id, last_attempt_at, last_success_at, etag, closed_etag, closed_read_to)
         VALUES (?1, ?2, ?2, ?3, ?4, ?5)
         ON CONFLICT (repository_id) DO UPDATE SET
             last_attempt_at = excluded.last_attempt_at, last_success_at = excluded.last_success_at,
             last_error_kind = NULL, last_error_message = NULL, etag = excluded.etag,
             closed_etag = excluded.closed_etag, closed_read_to = excluded.closed_read_to",
        params![
            id,
            Timestamp(now),
            bookmark.etag,
            bookmark.closed_etag,
            bookmark.closed_read_to.map(Timestamp),
        ],
    )?;
    Ok(())
}

/// Leaves the time of the last success alone: the stored data is still from then.
pub fn record_failure(c: &Connection, id: i64, error: &AppError, now: DateTime<Utc>) -> Result<()> {
    c.execute(
        "INSERT INTO sync_state (repository_id, last_attempt_at, last_error_kind, last_error_message)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (repository_id) DO UPDATE SET
             last_attempt_at = excluded.last_attempt_at,
             last_error_kind = excluded.last_error_kind, last_error_message = excluded.last_error_message",
        params![id, Timestamp(now), error.kind.as_str(), error.message],
    )?;
    Ok(())
}

/// Makes the next sync read both lists again, whatever happens to this one.
pub fn forget_etags(c: &Connection, id: i64) -> Result<()> {
    c.execute(
        "UPDATE sync_state SET etag = NULL, closed_etag = NULL WHERE repository_id = ?1",
        [id],
    )?;
    Ok(())
}
