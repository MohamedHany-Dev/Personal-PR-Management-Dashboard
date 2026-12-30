//! What happened lately, worked out from the stored pull requests and reviews.

use rusqlite::Connection;

use super::{Timestamp, enum_column};
use crate::domain::activity::{Activity, ActivityKind};
use crate::domain::error::Result;

/// How many events the dashboard asks for.
pub const SHOWN: u32 = 20;

/// The latest `limit` events in monitored repositories, newest first.
pub fn recent(c: &Connection, limit: u32) -> Result<Vec<Activity>> {
    // Someone who comments five times makes one entry. The author's own reviews
    // are replies, and bots comment on everything, so neither appears.
    let mut statement = c.prepare(
        "WITH events (pull_request_id, kind, at, actor) AS (
             SELECT github_id, 'opened', created_at, author_login FROM pull_requests
             UNION ALL
             SELECT github_id, state, coalesce(merged_at, closed_at), NULL FROM pull_requests WHERE state <> 'open'
             UNION ALL
             SELECT v.pull_request_id, v.state, max(v.submitted_at), v.reviewer_login
             FROM pull_request_reviews v JOIN pull_requests p ON p.github_id = v.pull_request_id
             WHERE v.state IN ('approved', 'changes_requested', 'commented') AND NOT v.is_bot
                   AND v.reviewer_login COLLATE NOCASE IS NOT p.author_login
             GROUP BY v.pull_request_id, v.reviewer_login, v.state
         )
         SELECT e.kind, e.at, e.actor, p.github_id, p.number, p.title, r.full_name
         FROM events e
         JOIN pull_requests p ON p.github_id = e.pull_request_id
         JOIN monitored_repositories r ON r.id = p.repository_id
         WHERE r.is_enabled = 1 AND e.at IS NOT NULL
         ORDER BY e.at DESC, p.github_id DESC
         LIMIT ?1",
    )?;
    let rows = statement.query_map([limit], |row| {
        Ok(Activity {
            kind: enum_column(row, "kind", ActivityKind::from_text)?,
            at: row.get::<_, Timestamp>("at")?.0,
            actor: row.get("actor")?,
            pull_request_id: row.get("github_id")?,
            number: row.get("number")?,
            title: row.get("title")?,
            repository: row.get("full_name")?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::pull_request::{PullRequest, PullRequestState, Review, ReviewState};
    use crate::infrastructure::persistence::database::Database;
    use crate::infrastructure::persistence::{pull_requests, repositories};
    use crate::test_support::{database_with_pull_request, pull_request, selection};
    use chrono::{DateTime, Utc};

    fn day(day: u32) -> DateTime<Utc> {
        format!("2026-12-{day:02}T09:00:00Z").parse().unwrap()
    }

    fn review(id: i64, reviewer: &str, state: ReviewState, at: u32) -> Review {
        Review {
            id,
            reviewer: Some(reviewer.into()),
            is_bot: false,
            state,
            submitted_at: Some(day(at)),
        }
    }

    fn save(db: &Database, pr: &PullRequest, reviews: &[Review]) {
        db.write(|c| pull_requests::save(c, 1, pr, Some(reviews), Utc::now()))
            .unwrap();
    }

    fn seen(db: &Database, limit: u32) -> Vec<(ActivityKind, Option<String>, i64)> {
        let recent = db.with(|c| recent(c, limit)).unwrap();
        recent.into_iter().map(|a| (a.kind, a.actor, a.number)).collect()
    }

    #[test]
    fn lists_openings_merges_and_reviews_newest_first() {
        let db = database_with_pull_request(); // number 12, opened by mona on day 1
        let mut merged = pull_request(13);
        merged.created_at = day(3);
        merged.state = PullRequestState::Merged;
        merged.merged_at = Some(day(8));
        merged.closed_at = Some(day(8));
        save(
            &db,
            &merged,
            &[
                review(1, "ana", ReviewState::ChangesRequested, 5),
                review(2, "ana", ReviewState::Approved, 7),
            ],
        );
        let mut closed = pull_request(14);
        closed.created_at = day(2);
        closed.state = PullRequestState::Closed;
        closed.closed_at = Some(day(6));
        save(&db, &closed, &[]);

        let (ana, mona) = (Some("ana".to_owned()), Some("mona".to_owned()));
        let expected = [
            (ActivityKind::Merged, None, 13),
            (ActivityKind::Approved, ana.clone(), 13),
            (ActivityKind::Closed, None, 14),
            (ActivityKind::ChangesRequested, ana, 13),
            (ActivityKind::Opened, mona.clone(), 13),
            (ActivityKind::Opened, mona.clone(), 14),
            (ActivityKind::Opened, mona, 12),
        ];
        assert_eq!(seen(&db, 50), expected);
        assert_eq!(seen(&db, 2), expected[..2]);
    }

    #[test]
    fn leaves_out_noise() {
        let db = database_with_pull_request();
        let bot = Review {
            is_bot: true,
            ..review(1, "review-bot[bot]", ReviewState::Commented, 9)
        };
        let reviews = [
            bot,
            review(2, "Mona", ReviewState::Commented, 10), // the author replying
            review(3, "ana", ReviewState::Commented, 11),
            review(4, "ana", ReviewState::Commented, 12), // only the latest of several comments
            review(5, "ben", ReviewState::Dismissed, 13),
            Review {
                submitted_at: None,
                ..review(6, "ben", ReviewState::Pending, 1)
            },
        ];
        save(&db, &pull_request(12), &reviews);

        let recent = db.with(|c| recent(c, 50)).unwrap();
        assert_eq!(recent.len(), 2, "{recent:?}");
        assert_eq!((recent[0].kind, recent[0].at), (ActivityKind::Commented, day(12)));
        assert_eq!(recent[1].kind, ActivityKind::Opened);
    }

    #[test]
    fn hides_deselected_repositories_and_guesses_no_dates() {
        let db = database_with_pull_request();
        db.write(|c| pull_requests::mark_closed(c, 1012, Utc::now())).unwrap();
        assert_eq!(seen(&db, 50), [(ActivityKind::Opened, Some("mona".to_owned()), 12)]);

        db.write(|c| repositories::set_monitored(c, &[selection(1, "acme", "api")], false, Utc::now()))
            .unwrap();
        assert!(seen(&db, 50).is_empty());
    }
}
