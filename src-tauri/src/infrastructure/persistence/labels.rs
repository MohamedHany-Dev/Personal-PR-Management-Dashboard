//! The user's own labels.

use chrono::{DateTime, Utc};
use rusqlite::{Connection, ErrorCode, params};

use super::{Timestamp, enum_column};
use crate::domain::customization::{Label, LabelColor, LabelInput};
use crate::domain::error::{AppError, Result};

pub fn list(c: &Connection) -> Result<Vec<Label>> {
    let mut statement = c.prepare("SELECT id, name, color FROM local_labels ORDER BY name")?;
    let rows = statement.query_map([], |row| {
        Ok(Label {
            id: row.get("id")?,
            name: row.get("name")?,
            color: enum_column(row, "color", LabelColor::from_text)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn create(c: &Connection, input: &LabelInput, now: DateTime<Utc>) -> Result<Label> {
    c.execute(
        "INSERT INTO local_labels (name, color, created_at) VALUES (?1, ?2, ?3)",
        params![input.name, input.color.as_str(), Timestamp(now)],
    )
    .map_err(|error| explain(error, input))?;
    Ok(Label {
        id: c.last_insert_rowid(),
        name: input.name.clone(),
        color: input.color,
    })
}

pub fn update(c: &Connection, id: i64, input: &LabelInput) -> Result<Label> {
    ensure_exists(c, id)?;
    c.execute(
        "UPDATE local_labels SET name = ?2, color = ?3 WHERE id = ?1",
        params![id, input.name, input.color.as_str()],
    )
    .map_err(|error| explain(error, input))?;
    Ok(Label {
        id,
        name: input.name.clone(),
        color: input.color,
    })
}

/// Also takes the label off every pull request that has it.
pub fn delete(c: &Connection, id: i64) -> Result<()> {
    ensure_exists(c, id)?;
    c.execute("DELETE FROM local_labels WHERE id = ?1", [id])?;
    Ok(())
}

pub(super) fn ensure_exists(c: &Connection, id: i64) -> Result<()> {
    let exists = "SELECT EXISTS (SELECT 1 FROM local_labels WHERE id = ?1)";
    if c.query_row(exists, [id], |row| row.get(0))? {
        Ok(())
    } else {
        Err(AppError::not_found("This label no longer exists."))
    }
}

/// The one rule the database checks for labels is that no two share a name.
fn explain(error: rusqlite::Error, input: &LabelInput) -> AppError {
    if error.sqlite_error_code() == Some(ErrorCode::ConstraintViolation) {
        AppError::validation(format!("You already have a label named “{}”.", input.name))
    } else {
        error.into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;
    use crate::infrastructure::persistence::database::Database;
    use crate::infrastructure::persistence::{customizations, pull_requests};
    use crate::test_support::database_with_pull_request;

    fn input(name: &str, color: LabelColor) -> LabelInput {
        LabelInput {
            name: name.into(),
            color,
        }
    }

    fn create(db: &Database, name: &str) -> Result<Label> {
        db.write(|c| super::create(c, &input(name, LabelColor::Blue), Utc::now()))
    }

    #[test]
    fn labels_are_listed_by_name() {
        let db = Database::in_memory();
        for name in ["needs QA", "Backend", "release"] {
            create(&db, name).unwrap();
        }
        let names: Vec<String> = db.with(|c| list(c)).unwrap().into_iter().map(|l| l.name).collect();
        assert_eq!(names, ["Backend", "needs QA", "release"]);
    }

    #[test]
    fn label_names_are_unique_ignoring_case() {
        let db = Database::in_memory();
        let backend = create(&db, "Backend").unwrap();
        let other = create(&db, "Other").unwrap();

        let error = create(&db, "BACKEND").unwrap_err();
        assert_eq!(error.kind, ErrorKind::Validation);
        assert!(error.message.contains("BACKEND"), "{}", error.message);

        let taken = db.write(|c| update(c, other.id, &input("backend", LabelColor::Red)));
        assert_eq!(taken.unwrap_err().kind, ErrorKind::Validation);
        db.write(|c| update(c, backend.id, &input("backend", LabelColor::Red)))
            .expect("a label may change its own case");
    }

    #[test]
    fn renaming_a_label_keeps_its_assignments() {
        let db = database_with_pull_request();
        let label = create(&db, "Backend").unwrap();
        db.write(|c| customizations::set_labels(c, 1012, &[label.id])).unwrap();

        let renamed = db
            .write(|c| update(c, label.id, &input("Server", LabelColor::Teal)))
            .unwrap();
        assert_eq!(
            renamed,
            Label {
                id: label.id,
                name: "Server".into(),
                color: LabelColor::Teal
            }
        );
        assert_eq!(db.with(|c| list(c)).unwrap(), [renamed]);
        assert_eq!(
            db.with(|c| pull_requests::list_open(c, None)).unwrap()[0]
                .local
                .label_ids,
            [label.id]
        );
    }

    #[test]
    fn deleting_a_label_removes_it_from_prs_only() {
        let db = database_with_pull_request();
        let label = create(&db, "Backend").unwrap();
        db.write(|c| customizations::set_labels(c, 1012, &[label.id])).unwrap();

        db.write(|c| delete(c, label.id)).unwrap();
        assert!(db.with(|c| list(c)).unwrap().is_empty());
        let open = db.with(|c| pull_requests::list_open(c, None)).unwrap();
        assert_eq!(open.len(), 1);
        assert!(open[0].local.label_ids.is_empty());
    }

    #[test]
    fn unknown_labels_are_not_found() {
        let db = Database::in_memory();
        let update = db.write(|c| update(c, 9, &input("x", LabelColor::Red)));
        assert_eq!(update.unwrap_err().kind, ErrorKind::NotFound);
        assert_eq!(db.write(|c| delete(c, 9)).unwrap_err().kind, ErrorKind::NotFound);
    }
}
