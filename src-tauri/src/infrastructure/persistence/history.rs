//! What became of the pull requests of the last weeks, worked out from the stored ones.

use chrono::{DateTime, Utc};
use rusqlite::Connection;

use super::{Timestamp, enum_column};
use crate::domain::error::Result;
use crate::domain::history::PastPullRequest;
use crate::domain::pull_request::PullRequestState;

/// Every pull request of a monitored repository that is open, or was at some time since `then`.
pub fn list(c: &Connection, then: DateTime<Utc>) -> Result<Vec<PastPullRequest>> {
    // The author's own reviews are replies, a bot is nobody who looks, and a draft waits for no one.
    let mut statement = c.prepare(
        "SELECT p.state, p.created_at, coalesce(p.merged_at, p.closed_at) AS ended_at,
                (SELECT min(v.submitted_at) FROM pull_request_reviews v
                 WHERE v.pull_request_id = p.github_id AND NOT p.is_draft AND NOT v.is_bot AND v.state <> 'pending'
                       AND v.reviewer_login COLLATE NOCASE IS NOT p.author_login) AS first_review_at
         FROM pull_requests p JOIN monitored_repositories r ON r.id = p.repository_id
         WHERE r.is_enabled = 1 AND (p.state = 'open' OR ended_at >= ?1)
         ORDER BY p.github_id",
    )?;
    let rows = statement.query_map([Timestamp(then)], |row| {
        let time = |column| Ok::<_, rusqlite::Error>(row.get::<_, Option<Timestamp>>(column)?.map(|at| at.0));
        Ok(PastPullRequest {
            state: enum_column(row, "state", PullRequestState::from_text)?,
            created_at: row.get::<_, Timestamp>("created_at")?.0,
            closed_at: time("ended_at")?,
            first_review_at: time("first_review_at")?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::pull_request::{PullRequest, Review, ReviewState};
    use crate::infrastructure::persistence::database::Database;
    use crate::infrastructure::persistence::{pull_requests, repositories};
    use crate::test_support::{database_with_pull_request, pull_request, selection};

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

    fn ended(number: i64, state: PullRequestState, on: u32) -> PullRequest {
        let mut pr = pull_request(number);
        pr.state = state;
        pr.closed_at = Some(day(on));
        pr.merged_at = (state == PullRequestState::Merged).then(|| day(on));
        pr
    }

    fn save(db: &Database, pr: &PullRequest, reviews: &[Review]) {
        db.write(|c| pull_requests::save(c, 1, pr, Some(reviews), Utc::now()))
            .unwrap();
    }

    /// The state, and the day of the end.
    fn seen(db: &Database, then: DateTime<Utc>) -> Vec<(PullRequestState, Option<DateTime<Utc>>)> {
        let past = db.with(|c| list(c, then)).unwrap();
        past.into_iter().map(|pr| (pr.state, pr.closed_at)).collect()
    }

    #[test]
    fn lists_what_is_open_and_what_ended_since_then() {
        let db = database_with_pull_request(); // number 12, open
        save(&db, &ended(13, PullRequestState::Merged, 8), &[]);
        save(&db, &ended(14, PullRequestState::Closed, 6), &[]);
        save(&db, &ended(15, PullRequestState::Merged, 4), &[]);

        let (open, merged, closed) = (
            (PullRequestState::Open, None),
            (PullRequestState::Merged, Some(day(8))),
            (PullRequestState::Closed, Some(day(6))),
        );
        assert_eq!(seen(&db, day(5)), [open, merged, closed]);
        assert_eq!(seen(&db, day(7)), [open, merged]);
        let first = &db.with(|c| list(c, day(5))).unwrap()[0];
        assert_eq!(first.created_at, day(1));
    }

    #[test]
    fn leaves_out_deselected_repositories_and_what_ended_nobody_knows_when() {
        let db = database_with_pull_request();
        db.write(|c| pull_requests::mark_closed(c, 1012, Utc::now())).unwrap();
        save(&db, &pull_request(13), &[]);
        assert_eq!(seen(&db, day(1)), [(PullRequestState::Open, None)]);

        db.write(|c| repositories::set_monitored(c, &[selection(1, "acme", "api")], false, Utc::now()))
            .unwrap();
        assert_eq!(seen(&db, day(1)), []);
    }

    #[test]
    fn the_first_review_is_the_first_by_another_person() {
        let db = database_with_pull_request();
        let bot = Review {
            is_bot: true,
            ..review(1, "review-bot[bot]", ReviewState::Commented, 2)
        };
        let unsent = Review {
            submitted_at: None,
            ..review(2, "ben", ReviewState::Pending, 2)
        };
        let reviews = [
            bot,
            unsent,
            review(3, "Mona", ReviewState::Commented, 3), // the author replying
            review(4, "ana", ReviewState::Approved, 6),
            review(5, "ben", ReviewState::Dismissed, 5),
        ];
        save(&db, &pull_request(12), &reviews);
        save(
            &db,
            &pull_request(13),
            &reviews[..3]
                .iter()
                .cloned()
                .map(|r| Review { id: r.id + 10, ..r })
                .collect::<Vec<_>>(),
        );
        let mut draft = pull_request(14);
        draft.is_draft = true;
        save(&db, &draft, &[review(24, "ana", ReviewState::Commented, 4)]);

        let past = db.with(|c| list(c, day(1))).unwrap();
        let first: Vec<_> = past.into_iter().map(|pr| pr.first_review_at).collect();
        assert_eq!(first, [Some(day(5)), None, None]);
    }
}
