//! What a person adds to a pull request. GitHub never sees any of it.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::error::{AppError, Result};

text_enum! {
    Priority {
        Critical => "critical",
        High => "high",
        Medium => "medium",
        Low => "low",
        None => "none",
    }
}

text_enum! {
    /// The window decides how each one looks in light and dark.
    LabelColor {
        Gray => "gray",
        Red => "red",
        Orange => "orange",
        Yellow => "yellow",
        Green => "green",
        Teal => "teal",
        Blue => "blue",
        Purple => "purple",
        Pink => "pink",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    pub id: i64,
    pub name: String,
    pub color: LabelColor,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelInput {
    pub name: String,
    pub color: LabelColor,
}

impl LabelInput {
    /// The same input with its name trimmed, or why it cannot be used.
    pub fn checked(self) -> Result<Self> {
        let name = self.name.trim();
        if name.is_empty() {
            return Err(AppError::validation("Give the label a name."));
        }
        if name.chars().count() > 40 || name.chars().any(char::is_control) {
            return Err(AppError::validation(
                "A label name is one line of at most 40 characters.",
            ));
        }
        Ok(Self {
            name: name.to_owned(),
            color: self.color,
        })
    }
}

/// Why the pull request is stuck, trimmed. An empty reason is allowed: "blocked" says enough.
pub fn checked_block_reason(reason: &str) -> Result<&str> {
    let reason = reason.trim();
    if reason.chars().count() > 500 {
        return Err(AppError::validation("A reason can have at most 500 characters."));
    }
    Ok(reason)
}

pub fn checked_notes(notes: &str) -> Result<&str> {
    if notes.chars().count() > 20_000 {
        return Err(AppError::validation("Notes can have at most 20,000 characters."));
    }
    Ok(notes)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalData {
    pub priority: Priority,
    pub is_blocked: bool,
    pub block_reason: String,
    pub notes: String,
    pub follow_up_at: Option<DateTime<Utc>>,
    pub label_ids: Vec<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;

    fn label(name: &str) -> Result<LabelInput> {
        LabelInput {
            name: name.into(),
            color: LabelColor::Blue,
        }
        .checked()
    }

    #[test]
    fn limits_are_enforced() {
        assert_eq!(label("  Needs QA ").unwrap().name, "Needs QA");
        assert!(label(&"é".repeat(40)).is_ok(), "characters count, not bytes");
        for name in ["", "   ", &"x".repeat(41), "two\nlines"] {
            assert_eq!(label(name).unwrap_err().kind, ErrorKind::Validation, "{name:?}");
        }

        assert_eq!(
            checked_block_reason("  waiting for infra ").unwrap(),
            "waiting for infra"
        );
        assert_eq!(checked_block_reason("").unwrap(), "");
        assert!(checked_block_reason(&"é".repeat(500)).is_ok());
        assert_eq!(
            checked_block_reason(&"x".repeat(501)).unwrap_err().kind,
            ErrorKind::Validation
        );

        let note = "  indented\n\n- keeps its layout\n";
        assert_eq!(checked_notes(note).unwrap(), note);
        assert!(checked_notes(&"é".repeat(20_000)).is_ok());
        assert_eq!(
            checked_notes(&"x".repeat(20_001)).unwrap_err().kind,
            ErrorKind::Validation
        );
    }
}
