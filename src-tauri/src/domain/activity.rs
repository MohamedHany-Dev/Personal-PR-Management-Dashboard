use chrono::{DateTime, Utc};
use serde::Serialize;

text_enum! {
    ActivityKind {
        Opened => "opened",
        Merged => "merged",
        Closed => "closed",
        Approved => "approved",
        ChangesRequested => "changes_requested",
        Commented => "commented",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub kind: ActivityKind,
    pub at: DateTime<Utc>,
    /// `None` when GitHub does not say who merged or closed it, or when the account is gone.
    pub actor: Option<String>,
    pub pull_request_id: i64,
    pub number: i64,
    pub title: String,
    pub repository: String,
}
