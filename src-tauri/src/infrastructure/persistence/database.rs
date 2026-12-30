//! Opens the database file and brings its schema up to date.

use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::Connection;

use crate::domain::error::{AppError, Result};

/// Applied in order. A released migration is never edited: add a new file instead.
const MIGRATIONS: &[&str] = &[
    include_str!("../../../migrations/0001_initial.sql"),
    include_str!("../../../migrations/0002_github_labels.sql"),
    include_str!("../../../migrations/0003_widget.sql"),
    include_str!("../../../migrations/0004_avatars.sql"),
    include_str!("../../../migrations/0005_history.sql"),
    include_str!("../../../migrations/0006_answers.sql"),
    include_str!("../../../migrations/0007_notifications.sql"),
];

pub struct Database {
    connection: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        Self::open_with(path, MIGRATIONS)
    }

    fn open_with(path: &Path, migrations: &[&str]) -> Result<Self> {
        if let Some(folder) = path.parent() {
            fs::create_dir_all(folder)
                .map_err(|error| AppError::storage(format!("PRFlow could not create its data folder ({error}).")))?;
        }
        let mut connection = Connection::open(path)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        prepare(&connection)?;
        migrate(&mut connection, migrations, Some(path))?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    #[cfg(test)]
    pub fn in_memory() -> Self {
        let mut connection = Connection::open_in_memory().unwrap();
        prepare(&connection).unwrap();
        migrate(&mut connection, MIGRATIONS, None).unwrap();
        Self {
            connection: Mutex::new(connection),
        }
    }

    /// Runs `work` with exclusive access to the connection.
    pub fn with<T>(&self, work: impl FnOnce(&mut Connection) -> Result<T>) -> Result<T> {
        let mut connection = self.connection.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        work(&mut connection)
    }

    /// Runs `work` in one transaction. An error undoes all of it.
    pub fn write<T>(&self, work: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        self.with(|connection| {
            let transaction = connection.transaction()?;
            let value = work(&transaction)?;
            transaction.commit()?;
            Ok(value)
        })
    }
}

fn prepare(connection: &Connection) -> Result<()> {
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.pragma_update(None, "foreign_keys", true)?;
    Ok(())
}

fn migrate(connection: &mut Connection, migrations: &[&str], path: Option<&Path>) -> Result<()> {
    let current = connection.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))? as usize;
    if current > migrations.len() {
        return Err(AppError::storage(
            "This data was saved by a newer version of PRFlow. Install the latest version to open it.",
        ));
    }
    if let Some(path) = path
        && (1..migrations.len()).contains(&current)
    {
        back_up(connection, &path.with_extension(format!("v{current}.bak.db")))?;
    }
    for (index, sql) in migrations.iter().enumerate().skip(current) {
        let transaction = connection.transaction()?;
        transaction.execute_batch(sql)?;
        transaction.pragma_update(None, "user_version", index as u32 + 1)?;
        transaction.commit()?;
    }
    Ok(())
}

/// Copies the database next to itself. Replaces the copy an earlier, failed upgrade left.
fn back_up(connection: &Connection, target: &Path) -> Result<()> {
    if target.exists() {
        fs::remove_file(target)
            .map_err(|error| AppError::storage(format!("PRFlow could not back up its data ({error}).")))?;
    }
    connection.execute("VACUUM INTO ?1", [target.to_string_lossy()])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;
    use crate::domain::settings::Theme;
    use crate::infrastructure::persistence::repositories::{self, Bookmark};
    use crate::infrastructure::persistence::settings;

    const FIRST: &[&str] = &[MIGRATIONS[0]];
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
    fn a_failed_write_leaves_nothing_behind() {
        let database = Database::in_memory();
        let result = database.write(|c| {
            c.execute(
                "INSERT INTO local_labels (name, color, created_at) VALUES ('Lost', 'blue', 'x')",
                [],
            )?;
            Err::<(), _>(AppError::validation("changed my mind"))
        });
        assert_eq!(result.unwrap_err().kind, ErrorKind::Validation);
        assert_eq!(number(&database, "SELECT count(*) FROM local_labels"), 0);

        database
            .write(|c| {
                Ok(c.execute(
                    "INSERT INTO local_labels (name, color, created_at) VALUES ('Kept', 'blue', 'x')",
                    [],
                )?)
            })
            .unwrap();
        assert_eq!(number(&database, "SELECT count(*) FROM local_labels"), 1);
    }

    #[test]
    fn creates_schema_and_enables_foreign_keys() {
        let folder = tempfile::tempdir().unwrap();
        let database = Database::open(&folder.path().join("new folder").join("prflow.db")).unwrap();
        assert_eq!(number(&database, "PRAGMA foreign_keys"), 1);
        assert_eq!(number(&database, "PRAGMA user_version"), MIGRATIONS.len() as i64);
        assert_eq!(number(&database, "SELECT sync_interval_minutes FROM app_settings"), 10);
    }

    #[test]
    fn reopening_keeps_data_and_does_not_rerun_migrations() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        add_label(&Database::open(&path).unwrap(), "Backend");

        let reopened = Database::open(&path).unwrap();
        assert_eq!(
            number(&reopened, "SELECT count(*) FROM local_labels WHERE name = 'Backend'"),
            1
        );
        assert_eq!(number(&reopened, "SELECT count(*) FROM app_settings"), 1);
        assert_eq!(
            std::fs::read_dir(folder.path())
                .unwrap()
                .filter(|f| { f.as_ref().unwrap().file_name().to_string_lossy().contains(".bak") })
                .count(),
            0,
            "nothing to upgrade, so nothing to back up"
        );
    }

    #[test]
    fn backs_up_an_existing_database_before_upgrading() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        add_label(&Database::open_with(&path, FIRST).unwrap(), "Backend");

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
    fn data_from_before_labels_were_read_is_kept_and_asked_for_again() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        let before = Database::open_with(&path, FIRST).unwrap();
        before
            .with(|c| {
                c.execute_batch(
                    "INSERT INTO monitored_repositories (id, owner, name, is_private, is_enabled, added_at) VALUES (1, 'acme', 'api', 0, 1, 'x');
                     INSERT INTO sync_state (repository_id, last_success_at, etag) VALUES (1, '2026-12-01T00:00:00Z', 'v1');
                     INSERT INTO pull_requests (github_id, repository_id, number, title, html_url, state, is_draft, created_at, updated_at, head_branch, base_branch, last_synced_at, reviews_synced_for)
                         VALUES (5, 1, 12, 't', 'u', 'open', 0, 'x', 'x', 'h', 'b', 'x', 'x');
                     INSERT INTO pull_request_metadata (pull_request_id, notes, updated_at) VALUES (5, 'mine', 'x');",
                )?;
                Ok(())
            })
            .unwrap();
        drop(before);

        let after = Database::open_with(&path, &MIGRATIONS[..2]).unwrap();
        // With the etag, GitHub would say "not modified" and never send the labels.
        assert_eq!(
            number(&after, "SELECT count(*) FROM sync_state WHERE etag IS NOT NULL"),
            0
        );
        assert_eq!(
            number(
                &after,
                "SELECT count(*) FROM sync_state WHERE last_success_at LIKE '2026%'"
            ),
            1
        );
        assert_eq!(
            number(
                &after,
                "SELECT count(*) FROM pull_requests WHERE reviews_synced_for = 'x'"
            ),
            1
        );
        assert_eq!(
            number(
                &after,
                "SELECT count(*) FROM pull_request_metadata WHERE notes = 'mine'"
            ),
            1
        );
        assert_eq!(number(&after, "SELECT count(*) FROM github_labels"), 0);
        assert!(folder.path().join("prflow.v1.bak.db").exists());
    }

    #[test]
    fn settings_from_before_the_widget_are_kept_and_it_is_switched_on() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        let before = Database::open_with(&path, &MIGRATIONS[..2]).unwrap();
        before
            .with(|c| {
                c.execute_batch("UPDATE app_settings SET sync_interval_minutes = 30, theme = 'dark'")?;
                Ok(())
            })
            .unwrap();
        drop(before);

        let after = Database::open(&path).unwrap();
        let (settings, place) = after
            .with(|c| Ok((settings::load(c)?, settings::widget_place(c)?)))
            .unwrap();
        assert_eq!((settings.sync_interval_minutes, settings.theme), (30, Theme::Dark));
        assert!(settings.show_widget);
        assert_eq!(place, None, "nobody has moved it yet");
        assert!(folder.path().join("prflow.v2.bak.db").exists());
    }

    #[test]
    fn settings_from_before_the_notifications_are_kept_and_they_are_switched_on() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        let before = Database::open_with(&path, &MIGRATIONS[..6]).unwrap();
        before
            .with(|c| {
                c.execute_batch("UPDATE app_settings SET sync_interval_minutes = 30, show_widget = 0")?;
                Ok(())
            })
            .unwrap();
        drop(before);

        let after = Database::open(&path).unwrap();
        let settings = after.with(|c| settings::load(c)).unwrap();
        assert_eq!((settings.sync_interval_minutes, settings.show_widget), (30, false));
        assert!(settings.announce_new);
        assert!(folder.path().join("prflow.v6.bak.db").exists());
    }

    #[test]
    fn data_from_before_the_pictures_is_kept_and_asked_for_again() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        let before = Database::open_with(&path, &MIGRATIONS[..3]).unwrap();
        before
            .with(|c| {
                c.execute_batch(
                    "INSERT INTO monitored_repositories (id, owner, name, is_private, is_enabled, added_at) VALUES (1, 'acme', 'api', 0, 1, 'x');
                     INSERT INTO sync_state (repository_id, last_success_at, etag) VALUES (1, '2026-12-01T00:00:00Z', 'v1');
                     INSERT INTO pull_requests (github_id, repository_id, number, title, html_url, state, is_draft, created_at, updated_at, head_branch, base_branch, last_synced_at, reviews_synced_for)
                         VALUES (5, 1, 12, 't', 'u', 'open', 0, 'x', 'x', 'h', 'b', 'x', 'x');
                     INSERT INTO pull_request_reviews (github_id, pull_request_id, reviewer_login, is_bot, state) VALUES (9, 5, 'ana', 0, 'approved');
                     INSERT INTO pull_request_metadata (pull_request_id, notes, updated_at) VALUES (5, 'mine', 'x');",
                )?;
                Ok(())
            })
            .unwrap();
        drop(before);

        let after = Database::open_with(&path, &MIGRATIONS[..4]).unwrap();
        for (expected, what) in [
            // GitHub names a picture only together with the pull request or the review.
            (0, "sync_state WHERE etag IS NOT NULL"),
            (0, "pull_requests WHERE reviews_synced_for IS NOT NULL"),
            (1, "sync_state WHERE last_success_at LIKE '2026%'"),
            (1, "pull_request_reviews WHERE reviewer_login = 'ana'"),
            (1, "pull_request_metadata WHERE notes = 'mine'"),
            (0, "avatars"),
        ] {
            assert_eq!(
                number(&after, &format!("SELECT count(*) FROM {what}")),
                expected,
                "{what}"
            );
        }
        assert!(folder.path().join("prflow.v3.bak.db").exists());
    }

    #[test]
    fn data_from_before_the_history_is_kept_and_only_the_history_is_asked_for() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        let before = Database::open_with(&path, &MIGRATIONS[..4]).unwrap();
        before
            .with(|c| {
                c.execute_batch(
                    "INSERT INTO monitored_repositories (id, owner, name, is_private, is_enabled, added_at) VALUES (1, 'acme', 'api', 0, 1, 'x');
                     INSERT INTO sync_state (repository_id, last_success_at, etag) VALUES (1, '2026-12-01T00:00:00Z', 'v1');",
                )?;
                Ok(())
            })
            .unwrap();
        drop(before);

        let after = Database::open_with(&path, &MIGRATIONS[..5]).unwrap();
        let targets = after.with(|c| repositories::sync_targets(c)).unwrap();
        let expected = Bookmark {
            etag: Some("v1".into()),
            closed_etag: None,
            closed_read_to: None,
        };
        assert_eq!(targets[0].bookmark, expected);
        assert!(folder.path().join("prflow.v4.bak.db").exists());
    }

    #[test]
    fn the_window_becomes_dark_unless_light_was_chosen() {
        for (before, after) in [("system", Theme::Dark), ("light", Theme::Light), ("dark", Theme::Dark)] {
            let folder = tempfile::tempdir().unwrap();
            let path = folder.path().join("prflow.db");
            Database::open_with(&path, &MIGRATIONS[..4])
                .unwrap()
                .with(|c| Ok(c.execute("UPDATE app_settings SET theme = ?1", [before])?))
                .unwrap();
            let settings = Database::open(&path).unwrap().with(|c| settings::load(c)).unwrap();
            assert_eq!(settings.theme, after, "{before}");
        }
    }

    #[test]
    fn data_from_before_the_answers_is_kept_and_open_requests_are_asked_about_again() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        let before = Database::open_with(&path, &MIGRATIONS[..5]).unwrap();
        before
            .with(|c| {
                c.execute_batch(
                    "INSERT INTO monitored_repositories (id, owner, name, is_private, is_enabled, added_at) VALUES (1, 'acme', 'api', 0, 1, 'x');
                     INSERT INTO sync_state (repository_id, last_success_at, etag, closed_etag) VALUES (1, '2026-12-01T00:00:00Z', 'v1', 'c1');
                     INSERT INTO pull_requests (github_id, repository_id, number, title, html_url, state, is_draft, created_at, updated_at, head_branch, base_branch, last_synced_at, reviews_synced_for)
                         VALUES (5, 1, 12, 't', 'u', 'open', 0, 'x', 'x', 'h', 'b', 'x', 'x'),
                                (6, 1, 13, 't', 'u', 'open', 0, 'x', 'x', 'h', 'b', 'x', 'x'),
                                (7, 1, 14, 't', 'u', 'merged', 0, 'x', 'x', 'h', 'b', 'x', 'x');
                     INSERT INTO requested_reviewers (pull_request_id, kind, login) VALUES (5, 'user', 'ana'), (6, 'team', 'Platform'), (7, 'user', 'ana');
                     INSERT INTO pull_request_metadata (pull_request_id, notes, updated_at) VALUES (5, 'mine', 'x');",
                )?;
                Ok(())
            })
            .unwrap();
        drop(before);

        let after = Database::open(&path).unwrap();
        for (expected, what) in [
            (0, "sync_state WHERE etag IS NOT NULL"),
            (
                1,
                "sync_state WHERE closed_etag = 'c1' AND last_success_at LIKE '2026%'",
            ),
            // Only where an open pull request asks a person can there be an answer.
            (1, "pull_requests WHERE reviews_synced_for IS NULL AND github_id = 5"),
            (2, "pull_requests WHERE reviews_synced_for = 'x'"),
            (3, "requested_reviewers"),
            (1, "pull_request_metadata WHERE notes = 'mine'"),
            (0, "answered_requests"),
        ] {
            assert_eq!(
                number(&after, &format!("SELECT count(*) FROM {what}")),
                expected,
                "{what}"
            );
        }
        assert!(folder.path().join("prflow.v5.bak.db").exists());
    }

    #[test]
    fn failed_migration_rolls_back_and_can_be_retried() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        add_label(&Database::open_with(&path, FIRST).unwrap(), "Backend");

        for _ in 0..2 {
            let error = Database::open_with(&path, &[MIGRATIONS[0], BROKEN]).err().unwrap();
            assert_eq!(error.kind, ErrorKind::Storage);
        }

        let untouched = Database::open_with(&path, FIRST).unwrap();
        assert_eq!(number(&untouched, "PRAGMA user_version"), 1);
        assert_eq!(
            number(
                &untouched,
                "SELECT count(*) FROM sqlite_master WHERE name = 'half_done'"
            ),
            0
        );
        assert_eq!(number(&untouched, "SELECT count(*) FROM local_labels"), 1);
    }

    #[test]
    fn refuses_a_database_from_a_newer_version() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("prflow.db");
        drop(Database::open_with(&path, &[MIGRATIONS, &[ADD_COLUMN]].concat()).unwrap());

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
