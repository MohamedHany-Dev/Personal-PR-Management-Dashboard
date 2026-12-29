//! What the user adds to a pull request. Synchronization never calls anything in here.

use chrono::{DateTime, Utc};
use rusqlite::{Connection, ToSql, params};

use super::{Timestamp, labels};
use crate::domain::customization::Priority;
use crate::domain::error::{AppError, Result};

pub fn set_priority(c: &Connection, id: i64, priority: Priority, now: DateTime<Utc>) -> Result<()> {
    set(c, id, "priority", priority.as_str(), now)
}

pub fn set_notes(c: &Connection, id: i64, notes: &str, now: DateTime<Utc>) -> Result<()> {
    set(c, id, "notes", notes, now)
}

/// Without a reason, the pull request is no longer blocked.
pub fn set_blocked(c: &Connection, id: i64, reason: Option<&str>, now: DateTime<Utc>) -> Result<()> {
    set(c, id, "is_blocked", reason.is_some(), now)?;
    set(c, id, "block_reason", reason.unwrap_or_default(), now)
}

pub fn set_follow_up(c: &Connection, id: i64, at: Option<DateTime<Utc>>, now: DateTime<Utc>) -> Result<()> {
    set(c, id, "follow_up_at", at.map(Timestamp), now)
}

/// Replaces the labels of one pull request.
pub fn set_labels(c: &Connection, id: i64, label_ids: &[i64]) -> Result<()> {
    ensure_exists(c, id)?;
    c.execute("DELETE FROM pull_request_labels WHERE pull_request_id = ?1", [id])?;
    for label_id in label_ids {
        labels::ensure_exists(c, *label_id)?;
        c.execute(
            "INSERT OR IGNORE INTO pull_request_labels (pull_request_id, local_label_id) VALUES (?1, ?2)",
            [id, *label_id],
        )?;
    }
    Ok(())
}

fn set(c: &Connection, id: i64, column: &'static str, value: impl ToSql, now: DateTime<Utc>) -> Result<()> {
    ensure_exists(c, id)?;
    c.execute(
        &format!(
            "INSERT INTO pull_request_metadata (pull_request_id, {column}, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (pull_request_id) DO UPDATE SET {column} = excluded.{column}, updated_at = excluded.updated_at"
        ),
        params![id, value, Timestamp(now)],
    )?;
    Ok(())
}

fn ensure_exists(c: &Connection, id: i64) -> Result<()> {
    let exists = "SELECT EXISTS (SELECT 1 FROM pull_requests WHERE github_id = ?1)";
    if c.query_row(exists, [id], |row| row.get(0))? {
        Ok(())
    } else {
        Err(AppError::not_found("This pull request is not in PRFlow."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::customization::{LabelColor, LabelInput, LocalData};
    use crate::domain::error::ErrorKind;
    use crate::infrastructure::persistence::database::Database;
    use crate::infrastructure::persistence::{labels, pull_requests};
    use crate::test_support::database_with_pull_request;

    const PR: i64 = 1012;

    fn now() -> DateTime<Utc> {
        "2026-12-29T09:00:00Z".parse().unwrap()
    }

    fn local(db: &Database) -> LocalData {
        db.with(|c| pull_requests::list_open(c, None)).unwrap().remove(0).local
    }

    #[test]
    fn each_value_round_trips_on_its_own() {
        let db = database_with_pull_request();
        let tomorrow = "2026-12-30T08:30:00Z".parse().unwrap();
        db.write(|c| set_priority(c, PR, Priority::Critical, now())).unwrap();
        db.write(|c| set_notes(c, PR, "ask Ana", now())).unwrap();
        db.write(|c| set_blocked(c, PR, Some("waiting for infra"), now()))
            .unwrap();
        db.write(|c| set_follow_up(c, PR, Some(tomorrow), now())).unwrap();
        let label = db
            .write(|c| {
                labels::create(
                    c,
                    &LabelInput {
                        name: "Backend".into(),
                        color: LabelColor::Blue,
                    },
                    now(),
                )
            })
            .unwrap();
        db.write(|c| set_labels(c, PR, &[label.id])).unwrap();

        let expected = LocalData {
            priority: Priority::Critical,
            is_blocked: true,
            block_reason: "waiting for infra".into(),
            notes: "ask Ana".into(),
            follow_up_at: Some(tomorrow),
            label_ids: vec![label.id],
        };
        assert_eq!(local(&db), expected);
    }

    #[test]
    fn values_can_be_cleared_again() {
        let db = database_with_pull_request();
        let untouched = local(&db);
        db.write(|c| set_priority(c, PR, Priority::High, now())).unwrap();
        db.write(|c| set_notes(c, PR, "ask Ana", now())).unwrap();
        db.write(|c| set_blocked(c, PR, Some("waiting"), now())).unwrap();
        db.write(|c| set_follow_up(c, PR, Some(now()), now())).unwrap();

        db.write(|c| set_priority(c, PR, Priority::None, now())).unwrap();
        db.write(|c| set_notes(c, PR, "", now())).unwrap();
        db.write(|c| set_blocked(c, PR, None, now())).unwrap();
        db.write(|c| set_follow_up(c, PR, None, now())).unwrap();
        assert_eq!(local(&db), untouched, "unblocking also clears the reason");
    }

    #[test]
    fn blocked_without_a_reason_is_still_blocked() {
        let db = database_with_pull_request();
        db.write(|c| set_blocked(c, PR, Some(""), now())).unwrap();
        assert!(local(&db).is_blocked);
    }

    #[test]
    fn setting_labels_replaces_the_earlier_ones() {
        let db = database_with_pull_request();
        let create = |name: &str| {
            let input = LabelInput {
                name: name.into(),
                color: LabelColor::Blue,
            };
            db.write(|c| labels::create(c, &input, now())).unwrap().id
        };
        let (one, two, three) = (create("One"), create("Two"), create("Three"));
        db.write(|c| set_labels(c, PR, &[one, two])).unwrap();
        db.write(|c| set_labels(c, PR, &[three, two, two])).unwrap();
        let mut ids = local(&db).label_ids;
        ids.sort();
        assert_eq!(ids, [two, three]);

        let error = db.write(|c| set_labels(c, PR, &[one, 999])).unwrap_err();
        assert_eq!(error.kind, ErrorKind::NotFound);
        assert_eq!(
            local(&db).label_ids.len(),
            2,
            "a failed change leaves the labels as they were"
        );
    }

    #[test]
    fn unknown_pr_is_not_found() {
        let db = database_with_pull_request();
        let missing = 5;
        for result in [
            db.write(|c| set_priority(c, missing, Priority::High, now())),
            db.write(|c| set_notes(c, missing, "x", now())),
            db.write(|c| set_blocked(c, missing, Some("x"), now())),
            db.write(|c| set_follow_up(c, missing, Some(now()), now())),
            db.write(|c| set_labels(c, missing, &[])),
        ] {
            assert_eq!(result.unwrap_err().kind, ErrorKind::NotFound);
        }
    }
}
