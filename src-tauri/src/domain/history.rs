//! What became of the pull requests of the last weeks: the source of the dashboard's charts.

use chrono::{DateTime, TimeDelta, Utc};
use serde::Serialize;

use super::pull_request::PullRequestState;

/// How far back PRFlow knows every pull request: twelve weeks, and a day more
/// because a week begins earlier or later depending on the time zone.
pub const PERIOD: TimeDelta = TimeDelta::days(12 * 7 + 1);

/// How far back it also knows the reviews of pull requests that are no longer open.
/// Each of them costs a request, so this is only what the weekly digest needs.
pub const REVIEWED_PERIOD: TimeDelta = TimeDelta::days(2 * 7);

/// One that is open, or was at some time during the period.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PastPullRequest {
    pub state: PullRequestState,
    pub created_at: DateTime<Utc>,
    /// When it was merged, or closed without that.
    pub closed_at: Option<DateTime<Utc>>,
    /// When someone else looked at it for the first time. `None` for drafts, for those
    /// nobody has looked at, and for those closed before the last two weeks.
    pub first_review_at: Option<DateTime<Utc>>,
}
