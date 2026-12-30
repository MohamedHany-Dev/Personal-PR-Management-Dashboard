//! The pictures of the people on pull requests, kept so that they are there without a connection.

use std::collections::HashSet;

use chrono::{DateTime, Utc};
use rusqlite::{Connection, params};
use serde::Serialize;

use super::{Timestamp, activity};
use crate::domain::avatar::{AvatarUrls, data_url};
use crate::domain::error::Result;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarItem {
    pub login: String,
    /// The picture itself, as a data URL.
    pub image: String,
}

/// A picture GitHub should be asked about.
#[derive(Debug, PartialEq, Eq)]
pub struct Due {
    pub login: String,
    pub url: String,
    pub etag: Option<String>,
}

/// Remembers where the pictures are. Those we have stay as they are.
pub fn note(c: &Connection, urls: &AvatarUrls) -> Result<()> {
    let mut statement = c.prepare(
        "INSERT INTO avatars (login, url) VALUES (?1, ?2)
         ON CONFLICT (login) DO UPDATE SET url = excluded.url",
    )?;
    for (login, url) in urls {
        statement.execute([login, url])?;
    }
    Ok(())
}

/// The people whose picture GitHub was not asked about since `then`, out of those the window
/// shows: everyone on an open pull request, and everyone in the recent activity.
pub fn due(c: &Connection, then: DateTime<Utc>) -> Result<Vec<Due>> {
    let events = activity::recent(c, activity::SHOWN)?;
    let active: HashSet<String> = events
        .into_iter()
        .filter_map(|event| Some(event.actor?.to_lowercase()))
        .collect();
    let mut statement = c.prepare(
        "WITH open AS (
             SELECT github_id, author_login
             FROM pull_requests JOIN monitored_repositories r ON r.id = repository_id
             WHERE state = 'open' AND is_enabled = 1
         )
         SELECT login, url, etag, coalesce(login IN (
             SELECT author_login FROM open
             UNION
             SELECT login FROM requested_reviewers JOIN open ON github_id = pull_request_id WHERE kind = 'user'
             UNION
             SELECT reviewer_login FROM pull_request_reviews r JOIN open ON open.github_id = r.pull_request_id
         ), FALSE) AS has_open  -- null when someone among them has deleted their account
         FROM avatars
         WHERE checked_at IS NULL OR checked_at < ?1
         ORDER BY login",
    )?;
    let mut rows = statement.query([Timestamp(then)])?;
    let mut due = Vec::new();
    while let Some(row) = rows.next()? {
        let login: String = row.get("login")?;
        if row.get("has_open")? || active.contains(&login.to_lowercase()) {
            due.push(Due {
                login,
                url: row.get("url")?,
                etag: row.get("etag")?,
            });
        }
    }
    Ok(due)
}

/// Stores what GitHub answered. Without `image` it has none.
pub fn save(c: &Connection, login: &str, image: Option<&[u8]>, etag: Option<&str>, now: DateTime<Utc>) -> Result<()> {
    c.execute(
        "UPDATE avatars SET image = ?2, etag = ?3, checked_at = ?4 WHERE login = ?1",
        params![login, image, etag, Timestamp(now)],
    )?;
    Ok(())
}

/// For a picture that is still the same.
pub fn mark_checked(c: &Connection, login: &str, now: DateTime<Utc>) -> Result<()> {
    c.execute(
        "UPDATE avatars SET checked_at = ?2 WHERE login = ?1",
        params![login, Timestamp(now)],
    )?;
    Ok(())
}

/// Everyone who has a picture.
pub fn list(c: &Connection) -> Result<Vec<AvatarItem>> {
    let mut statement = c.prepare("SELECT login, image FROM avatars WHERE image IS NOT NULL ORDER BY login")?;
    let mut rows = statement.query([])?;
    let mut items = Vec::new();
    while let Some(row) = rows.next()? {
        if let Some(image) = data_url(row.get_ref("image")?.as_blob().unwrap_or_default()) {
            let login = row.get("login")?;
            items.push(AvatarItem { login, image });
        }
    }
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::pull_request::{PullRequestState, RequestedReviewer, Review, ReviewState, ReviewerKind};
    use crate::infrastructure::persistence::database::Database;
    use crate::infrastructure::persistence::{pull_requests, repositories};
    use crate::test_support::{database_with_pull_request, png, pull_request, selection};

    fn at(day: u32) -> DateTime<Utc> {
        format!("2026-12-{day:02}T09:00:00Z").parse().unwrap()
    }

    /// Each of these people opened something, and GitHub said where their pictures are.
    fn database_with(people: &[&str]) -> Database {
        let db = database_with_pull_request(); // number 12
        db.write(|c| {
            pull_requests::mark_closed(c, pull_request(12).id, at(1))?;
            for (number, login) in (20..).zip(people) {
                let mut pr = pull_request(number);
                pr.author = Some(login.to_string());
                pull_requests::save(c, 1, &pr, None, at(1))?;
            }
            note(c, &urls(people))
        })
        .unwrap();
        db
    }

    fn urls(people: &[&str]) -> AvatarUrls {
        let urls = people.iter().map(|login| (login.to_string(), format!("at/{login}")));
        urls.collect()
    }

    fn due_logins(db: &Database, then: DateTime<Utc>) -> Vec<String> {
        let due = db.with(|c| due(c, then)).unwrap();
        due.into_iter().map(|due| due.login).collect()
    }

    fn shown(db: &Database) -> Vec<(String, String)> {
        let items = db.with(|c| list(c)).unwrap();
        items.into_iter().map(|item| (item.login, item.image)).collect()
    }

    #[test]
    fn keeps_a_picture_until_it_is_time_to_ask_again() {
        let db = database_with(&["ana", "ben", "carl"]);
        assert_eq!(due_logins(&db, at(1)), ["ana", "ben", "carl"], "never asked");
        assert_eq!(shown(&db), []);

        db.with(|c| save(c, "ana", Some(&png(80)), Some("\"a1\""), at(5)))
            .unwrap();
        db.with(|c| save(c, "ben", None, Some("\"b1\""), at(6))).unwrap();
        assert_eq!(due_logins(&db, at(5)), ["carl"]);
        assert_eq!(shown(&db), [("ana".to_owned(), data_url(&png(80)).unwrap())]);

        let expected = Due {
            login: "ana".into(),
            url: "at/ana".into(),
            etag: Some("\"a1\"".into()),
        };
        assert_eq!(db.with(|c| due(c, at(6))).unwrap()[0], expected);
        db.with(|c| mark_checked(c, "ana", at(7))).unwrap();
        assert_eq!(due_logins(&db, at(7)), ["ben", "carl"]);
        assert_eq!(shown(&db).len(), 1, "still there");
    }

    #[test]
    fn a_new_address_keeps_the_picture_and_logins_ignore_case() {
        let db = database_with(&["ana"]);
        db.with(|c| save(c, "ana", Some(&png(80)), None, at(5))).unwrap();

        let moved = AvatarUrls::from([("Ana".to_owned(), "elsewhere".to_owned())]);
        db.with(|c| note(c, &moved)).unwrap();
        assert_eq!(shown(&db).len(), 1);
        let due = db.with(|c| due(c, at(9))).unwrap();
        assert_eq!((due.len(), due[0].url.as_str()), (1, "elsewhere"));
    }

    #[test]
    fn whoever_took_the_picture_away_has_none() {
        let db = database_with(&["ana"]);
        db.with(|c| save(c, "ana", Some(&png(80)), Some("\"a1\""), at(5)))
            .unwrap();
        db.with(|c| save(c, "ana", None, Some("\"a2\""), at(6))).unwrap();
        assert_eq!(shown(&db), []);
    }

    #[test]
    fn only_people_who_are_shown_are_worth_asking_about() {
        let db = database_with(&["mona"]);
        let mut other = pull_request(13);
        other.author = None;
        let ask = |kind, login: &str| RequestedReviewer {
            kind,
            login: login.into(),
        };
        other.requested_reviewers = vec![ask(ReviewerKind::User, "Ana"), ask(ReviewerKind::Team, "platform")];
        let review = |id, reviewer: Option<&str>| Review {
            id,
            reviewer: reviewer.map(Into::into),
            is_bot: false,
            state: ReviewState::Approved,
            submitted_at: Some(at(2)),
        };
        let reviews = [review(1, Some("ben")), review(2, None)];
        db.write(|c| {
            pull_requests::save(c, 1, &other, Some(&reviews), at(2))?;
            note(c, &urls(&["ana", "ben", "platform", "zoe"]))
        })
        .unwrap();
        assert_eq!(due_logins(&db, at(9)), ["ana", "ben", "mona"]);

        // The recent activity still tells of the review by ben.
        db.with(|c| pull_requests::mark_closed(c, other.id, at(4))).unwrap();
        assert_eq!(due_logins(&db, at(9)), ["ben", "mona"]);
    }

    #[test]
    fn people_in_the_recent_activity_are_shown_until_there_is_enough_of_others() {
        let db = database_with(&[]);
        let merged = |number, author: &str, day| {
            let mut pr = pull_request(number);
            pr.author = Some(author.into());
            pr.state = PullRequestState::Merged;
            (pr.created_at, pr.closed_at, pr.merged_at) = (at(day), Some(at(day)), Some(at(day)));
            pr
        };
        db.write(|c| {
            pull_requests::save(c, 1, &merged(40, "Zoe", 5), None, at(5))?;
            note(c, &urls(&["ana", "zoe"]))
        })
        .unwrap();
        assert_eq!(due_logins(&db, at(9)), ["zoe"]);

        db.with(|c| save(c, "zoe", Some(&png(80)), None, at(5))).unwrap();
        db.write(|c| {
            // Each of them is opened and merged, which makes two events.
            (50..50 + i64::from(activity::SHOWN / 2))
                .try_for_each(|number| pull_requests::save(c, 1, &merged(number, "ana", 6), None, at(6)))
        })
        .unwrap();
        assert_eq!(due_logins(&db, at(9)), ["ana"]);
        assert_eq!(shown(&db).len(), 1, "the picture stays");
    }

    #[test]
    fn nobody_is_asked_about_for_a_repository_that_is_not_followed_any_more() {
        let db = database_with(&["ana"]);
        db.with(|c| repositories::set_monitored(c, &[selection(1, "acme", "api")], false, at(2)))
            .unwrap();
        assert_eq!(due_logins(&db, at(9)), [""; 0]);
    }
}
