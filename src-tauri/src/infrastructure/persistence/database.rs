//! Opens the database file and brings its schema up to date.

use std::path::Path;
use std::sync::Mutex;

use rusqlite::Connection;

use crate::domain::error::{AppError, Result};

/// Applied in order. A released migration is never edited: add a new file instead.
const MIGRATIONS: &[&str] = &[include_str!("../../../migrations/0001_initial.sql")];

pub struct Database {
    connection: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        Self::open_with(path, MIGRATIONS)
    }

    fn open_with(_path: &Path, _migrations: &[&str]) -> Result<Self> {
        Err(AppError::storage("not implemented"))
    }

    /// Runs `work` with exclusive access to the connection.
    pub fn with<T>(&self, work: impl FnOnce(&mut Connection) -> Result<T>) -> Result<T> {
        let mut connection = self.connection.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        work(&mut connection)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;

    const ADD_COLUMN: &str = "ALTER TABLE local_labels ADD COLUMN position INTEGER NOT NULL DEFAULT 0;";
    const BROKEN: &str = "CREATE TABLE half_done (id INTEGER) STRICT; SELECT * FROM no_such_table;";

    fn number(database: &Database, sql: &str) -> i64 {
        database.with(|c| Ok(c.query_row(sql, [], |row| row.get(0))?)).unwrap()
    }

    fn add_label(database: &Database, name: &str) {
        database
            .with(|c| {
                c.execute(
                    "INSERT INTO local_labels (name, color, created_at) VALUES (?1, 'blue', '2026-12-01T00:00:00Z')",
                    [name],
                )?;
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn creates_schema_and_enables_foreign_keys() {
        let folder = tempfile::tempdir().unwrap();
        let database = Database::open(&folder.path().join("new folder").join("prflow.db")).unwrap();
        assert_eq!(number(&database, "PRAGMA foreign_keys"), 1);
        assert_eq!(number(&database, "PRAGMA user_version"), 1);
        assert_eq!(number(&database, "SELECT sync_interval_minutes FROM app_settings"), 10);
    }

    #[test]
    fn reopening_keeps_data_and_does_not_rerun_migrations() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        add_label(&Database::open(&path).unwrap(), "Backend");

        let reopened = Database::open(&path).unwrap();
        assert_eq!(number(&reopened, "SELECT count(*) FROM local_labels WHERE name = 'Backend'"), 1);
        assert_eq!(number(&reopened, "SELECT count(*) FROM app_settings"), 1);
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().filter(|f| {
            f.as_ref().unwrap().file_name().to_string_lossy().contains(".bak")
        }).count(), 0, "nothing to upgrade, so nothing to back up");
    }

    #[test]
    fn backs_up_an_existing_database_before_upgrading() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        add_label(&Database::open(&path).unwrap(), "Backend");

        let upgraded = Database::open_with(&path, &[MIGRATIONS[0], ADD_COLUMN]).unwrap();
        assert_eq!(number(&upgraded, "PRAGMA user_version"), 2);
        assert_eq!(number(&upgraded, "SELECT position FROM local_labels"), 0);

        let backup = Connection::open(folder.path().join("prflow.v1.bak.db")).unwrap();
        let (version, labels): (i64, i64) = backup
            .query_row(
                "SELECT (SELECT user_version FROM pragma_user_version), (SELECT count(*) FROM local_labels)",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!((version, labels), (1, 1));
    }

    #[test]
    fn failed_migration_rolls_back_and_can_be_retried() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        add_label(&Database::open(&path).unwrap(), "Backend");

        for _ in 0..2 {
            let error = Database::open_with(&path, &[MIGRATIONS[0], BROKEN]).err().unwrap();
            assert_eq!(error.kind, ErrorKind::Storage);
        }

        let untouched = Database::open(&path).unwrap();
        assert_eq!(number(&untouched, "PRAGMA user_version"), 1);
        assert_eq!(number(&untouched, "SELECT count(*) FROM sqlite_master WHERE name = 'half_done'"), 0);
        assert_eq!(number(&untouched, "SELECT count(*) FROM local_labels"), 1);
    }

    #[test]
    fn refuses_a_database_from_a_newer_version() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        drop(Database::open_with(&path, &[MIGRATIONS[0], ADD_COLUMN]).unwrap());

        let error = Database::open(&path).err().unwrap();
        assert_eq!(error.kind, ErrorKind::Storage);
        assert!(error.message.contains("newer version"), "{}", error.message);
    }

    #[test]
    fn a_pull_request_with_notes_cannot_be_deleted() {
        let folder = tempfile::tempdir().unwrap();
        let database = Database::open(&folder.path().join("prflow.db")).unwrap();
        let deleted = database.with(|c| {
            c.execute_batch(
                "INSERT INTO monitored_repositories (id, owner, name, is_private, is_enabled, added_at) VALUES (1, 'acme', 'api', 0, 1, 'x');
                 INSERT INTO pull_requests (github_id, repository_id, number, title, html_url, state, is_draft, created_at, updated_at, head_branch, base_branch, last_synced_at)
                     VALUES (5, 1, 12, 't', 'u', 'open', 0, 'x', 'x', 'h', 'b', 'x');
                 INSERT INTO pull_request_metadata (pull_request_id, notes, updated_at) VALUES (5, 'mine', 'x');",
            )?;
            Ok(c.execute("DELETE FROM pull_requests", [])?)
        });
        assert!(deleted.is_err());
        assert_eq!(number(&database, "SELECT count(*) FROM pull_request_metadata"), 1);
    }
}
