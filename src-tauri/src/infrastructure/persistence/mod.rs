//! SQLite storage. Functions take a connection so callers decide the transaction.

pub mod account;
pub mod activity;
pub mod avatars;
pub mod customizations;
pub mod database;
pub mod history;
pub mod labels;
pub mod pull_requests;
pub mod repositories;
pub mod settings;

use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::Row;
use rusqlite::types::{Assign, FromSql, FromSqlError, FromSqlResult, ToSql, Type, ValueRef};

use crate::domain::error::AppError;

impl From<rusqlite::Error> for AppError {
    fn from(error: rusqlite::Error) -> Self {
        Self::storage(format!("PRFlow could not read or save its local data ({error})."))
    }
}

/// A moment, stored as UTC text such as 2026-12-29T09:30:00Z.
struct Timestamp(DateTime<Utc>);

impl ToSql for Timestamp {
    fn to_sql(&self, target: Assign) -> rusqlite::Result<()> {
        self.0.to_rfc3339_opts(SecondsFormat::Secs, true).into_sql(target)
    }
}

impl FromSql for Timestamp {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        value.as_str()?.parse().map(Self).map_err(FromSqlError::other)
    }
}

/// Reads a column that holds the text form of one of the domain's enums.
fn enum_column<T>(row: &Row<'_>, column: &str, from_text: fn(&str) -> Option<T>) -> rusqlite::Result<T> {
    let text: String = row.get(column)?;
    from_text(&text).ok_or_else(|| {
        let index = row.as_ref().column_index(column).unwrap_or_default();
        rusqlite::Error::FromSqlConversionFailure(index, Type::Text, format!("unknown value {text:?}").into())
    })
}
