//! Pull requests as synchronized, and as shown together with local data.

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;

use super::{Timestamp, enum_column};
use crate::domain::customization::{LocalData, Priority};
use crate::domain::error::{AppError, Result};
use crate::domain::pull_request::{
    Answer, Attention, GitHubLabel, PullRequest, PullRequestState, RequestedReviewer, Review, ReviewState,
    ReviewStatus, ReviewerKind, ReviewerStatus, attention, is_same_login, review_summary,
};

/// One row of the pull request list, from whichever repository it comes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestItem {
    pub id: i64,
    pub number: i64,
    pub title: String,
    pub url: String,
    pub repository_id: i64,
    /// Such as "acme/api".
    pub repository: String,
    pub author: Option<String>,
    pub is_mine: bool,
    pub is_draft: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub head_branch: String,
    pub base_branch: String,
    /// What it carries on GitHub, by name. The user's own labels are in `local`.
    pub labels: Vec<GitHubLabel>,
    pub review_status: ReviewStatus,
    pub reviewers: Vec<ReviewerStatus>,
    pub attention: Attention,
    /// The user's own data, kept apart from GitHub's.
    pub local: LocalData,
}

/// What we already know about a pull request before asking GitHub again.
pub struct Known {
    pub id: i64,
    pub number: i64,
    pub is_open: bool,
    /// The `updated_at` our stored reviews belong to.
    pub reviews_synced_for: Option<DateTime<Utc>>,
}

pub fn known(c: &Connection, repository_id: i64) -> Result<Vec<Known>> {
    let mut statement = c.prepare(
        "SELECT github_id, number, state = 'open' AS is_open, reviews_synced_for
         FROM pull_requests WHERE repository_id = ?1",
    )?;
    let rows = statement.query_map([repository_id], |row| {
        Ok(Known {
            id: row.get("github_id")?,
            number: row.get("number")?,
            is_open: row.get("is_open")?,
            reviews_synced_for: row.get::<_, Option<Timestamp>>("reviews_synced_for")?.map(|at| at.0),
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Stores GitHub's version of a pull request. Without `reviews`, the stored ones stay.
/// Never touches what the user added.
pub fn save(
    c: &Connection,
    repository_id: i64,
    pr: &PullRequest,
    reviews: Option<&[Review]>,
    now: DateTime<Utc>,
) -> Result<()> {
    c.execute(
        "INSERT INTO pull_requests (
             github_id, repository_id, number, title, author_login, html_url, state, is_draft,
             created_at, updated_at, closed_at, merged_at, head_branch, base_branch, last_synced_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT (github_id) DO UPDATE SET
             title = excluded.title, author_login = excluded.author_login, html_url = excluded.html_url,
             state = excluded.state, is_draft = excluded.is_draft,
             updated_at = excluded.updated_at, closed_at = excluded.closed_at, merged_at = excluded.merged_at,
             head_branch = excluded.head_branch, base_branch = excluded.base_branch,
             last_synced_at = excluded.last_synced_at",
        params![
            pr.id,
            repository_id,
            pr.number,
            pr.title,
            pr.author,
            pr.url,
            pr.state.as_str(),
            pr.is_draft,
            Timestamp(pr.created_at),
            Timestamp(pr.updated_at),
            pr.closed_at.map(Timestamp),
            pr.merged_at.map(Timestamp),
            pr.head_branch,
            pr.base_branch,
            Timestamp(now),
        ],
    )?;

    c.execute("DELETE FROM requested_reviewers WHERE pull_request_id = ?1", [pr.id])?;
    for reviewer in &pr.requested_reviewers {
        c.execute(
            "INSERT OR IGNORE INTO requested_reviewers (pull_request_id, kind, login) VALUES (?1, ?2, ?3)",
            params![pr.id, reviewer.kind.as_str(), reviewer.login],
        )?;
    }

    c.execute("DELETE FROM github_labels WHERE pull_request_id = ?1", [pr.id])?;
    for label in &pr.labels {
        c.execute(
            "INSERT OR IGNORE INTO github_labels (pull_request_id, name, color) VALUES (?1, ?2, ?3)",
            params![pr.id, label.name, label.color],
        )?;
    }

    if let Some(reviews) = reviews {
        c.execute("DELETE FROM pull_request_reviews WHERE pull_request_id = ?1", [pr.id])?;
        for review in reviews {
            c.execute(
                "INSERT OR REPLACE INTO pull_request_reviews
                     (github_id, pull_request_id, reviewer_login, is_bot, state, submitted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    review.id,
                    pr.id,
                    review.reviewer,
                    review.is_bot,
                    review.state.as_str(),
                    review.submitted_at.map(Timestamp),
                ],
            )?;
        }
        c.execute(
            "UPDATE pull_requests SET reviews_synced_for = ?2 WHERE github_id = ?1",
            params![pr.id, Timestamp(pr.updated_at)],
        )?;
    }
    Ok(())
}

/// Replaces who has answered a request for review with comments.
pub fn save_answers(c: &Connection, id: i64, answers: &[Answer]) -> Result<()> {
    c.execute("DELETE FROM answered_requests WHERE pull_request_id = ?1", [id])?;
    for answer in answers {
        c.execute(
            "INSERT OR IGNORE INTO answered_requests (pull_request_id, login, answered_at) VALUES (?1, ?2, ?3)",
            params![id, answer.login, Timestamp(answer.at)],
        )?;
    }
    Ok(())
}

/// For a pull request GitHub no longer knows. When it closed is anyone's guess, so that stays empty.
pub fn mark_closed(c: &Connection, id: i64, now: DateTime<Utc>) -> Result<()> {
    c.execute(
        "UPDATE pull_requests SET state = 'closed', last_synced_at = ?2 WHERE github_id = ?1",
        params![id, Timestamp(now)],
    )?;
    Ok(())
}

/// The address of a pull request on GitHub.
pub fn url(c: &Connection, id: i64) -> Result<String> {
    let url = c.query_row("SELECT html_url FROM pull_requests WHERE github_id = ?1", [id], |row| {
        row.get(0)
    });
    url.optional()?
        .ok_or_else(|| AppError::not_found("This pull request is not in PRFlow."))
}

/// Every open pull request of every monitored repository. `me` is the connected login.
pub fn list_open(c: &Connection, me: Option<&str>) -> Result<Vec<PullRequestItem>> {
    let mut requested = by_open_pull_request(c, "requested_reviewers", |row| {
        Ok(RequestedReviewer {
            kind: enum_column(row, "kind", ReviewerKind::from_text)?,
            login: row.get("login")?,
        })
    })?;
    let mut answers = by_open_pull_request(c, "answered_requests", |row| {
        Ok(Answer {
            login: row.get("login")?,
            at: row.get::<_, Timestamp>("answered_at")?.0,
        })
    })?;
    let mut reviews = by_open_pull_request(c, "pull_request_reviews", |row| {
        Ok(Review {
            id: row.get("github_id")?,
            reviewer: row.get("reviewer_login")?,
            is_bot: row.get("is_bot")?,
            state: enum_column(row, "state", ReviewState::from_text)?,
            submitted_at: row.get::<_, Option<Timestamp>>("submitted_at")?.map(|at| at.0),
        })
    })?;
    let mut labels = by_open_pull_request(c, "github_labels", |row| {
        Ok(GitHubLabel {
            name: row.get("name")?,
            color: row.get("color")?,
        })
    })?;
    let mut local_label_ids = by_open_pull_request(c, "pull_request_labels", |row| row.get("local_label_id"))?;

    let mut statement = c.prepare(
        "SELECT p.*, r.full_name AS repository,
                coalesce(m.priority, 'none') AS priority, coalesce(m.is_blocked, 0) AS is_blocked,
                coalesce(m.block_reason, '') AS block_reason, coalesce(m.notes, '') AS notes, m.follow_up_at
         FROM pull_requests p
         JOIN monitored_repositories r ON r.id = p.repository_id
         LEFT JOIN pull_request_metadata m ON m.pull_request_id = p.github_id
         WHERE p.state = 'open' AND r.is_enabled = 1
         ORDER BY p.created_at, p.github_id",
    )?;
    let rows = statement.query_map([], |row| {
        let id = row.get("github_id")?;
        let mut labels = labels.remove(&id).unwrap_or_default();
        labels.sort_by_cached_key(|label| label.name.to_lowercase());
        let pr = pull_request(row, labels, requested.remove(&id).unwrap_or_default())?;
        let summary = review_summary(
            pr.author.as_deref(),
            &pr.requested_reviewers,
            &answers.remove(&id).unwrap_or_default(),
            &reviews.remove(&id).unwrap_or_default(),
        );
        Ok(PullRequestItem {
            id,
            repository_id: row.get("repository_id")?,
            repository: row.get("repository")?,
            is_mine: is_same_login(pr.author.as_deref(), me),
            attention: attention(&pr, &summary, me),
            review_status: summary.status,
            reviewers: summary.reviewers,
            local: LocalData {
                priority: enum_column(row, "priority", Priority::from_text)?,
                is_blocked: row.get("is_blocked")?,
                block_reason: row.get("block_reason")?,
                notes: row.get("notes")?,
                follow_up_at: row.get::<_, Option<Timestamp>>("follow_up_at")?.map(|at| at.0),
                label_ids: local_label_ids.remove(&id).unwrap_or_default(),
            },
            number: pr.number,
            title: pr.title,
            url: pr.url,
            author: pr.author,
            is_draft: pr.is_draft,
            created_at: pr.created_at,
            updated_at: pr.updated_at,
            head_branch: pr.head_branch,
            base_branch: pr.base_branch,
            labels: pr.labels,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn pull_request(
    row: &Row<'_>,
    labels: Vec<GitHubLabel>,
    requested_reviewers: Vec<RequestedReviewer>,
) -> rusqlite::Result<PullRequest> {
    Ok(PullRequest {
        id: row.get("github_id")?,
        number: row.get("number")?,
        title: row.get("title")?,
        url: row.get("html_url")?,
        author: row.get("author_login")?,
        state: enum_column(row, "state", PullRequestState::from_text)?,
        is_draft: row.get("is_draft")?,
        created_at: row.get::<_, Timestamp>("created_at")?.0,
        updated_at: row.get::<_, Timestamp>("updated_at")?.0,
        closed_at: row.get::<_, Option<Timestamp>>("closed_at")?.map(|at| at.0),
        merged_at: row.get::<_, Option<Timestamp>>("merged_at")?.map(|at| at.0),
        head_branch: row.get("head_branch")?,
        base_branch: row.get("base_branch")?,
        labels,
        requested_reviewers,
    })
}

/// The rows of a table that belong to open pull requests, grouped by pull request id.
fn by_open_pull_request<T>(
    c: &Connection,
    table: &'static str,
    read: fn(&Row<'_>) -> rusqlite::Result<T>,
) -> Result<HashMap<i64, Vec<T>>> {
    let mut statement = c.prepare(&format!(
        "SELECT * FROM {table} WHERE pull_request_id IN (SELECT github_id FROM pull_requests WHERE state = 'open')"
    ))?;
    let mut rows = statement.query([])?;
    let mut groups: HashMap<i64, Vec<T>> = HashMap::new();
    while let Some(row) = rows.next()? {
        groups.entry(row.get("pull_request_id")?).or_default().push(read(row)?);
    }
    Ok(groups)
}
