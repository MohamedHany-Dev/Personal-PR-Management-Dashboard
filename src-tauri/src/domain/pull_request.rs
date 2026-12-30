//! Pull requests, and the rules that decide whose turn it is.

use chrono::{DateTime, Utc};
use serde::Serialize;

text_enum! {
    PullRequestState { Open => "open", Closed => "closed", Merged => "merged" }
}

text_enum! {
    /// GitHub's state for one submitted review. `Pending` is my own unsubmitted draft.
    ReviewState {
        Approved => "approved",
        ChangesRequested => "changes_requested",
        Commented => "commented",
        Dismissed => "dismissed",
        Pending => "pending",
    }
}

text_enum! {
    ReviewerKind { User => "user", Team => "team" }
}

text_enum! {
    /// Where a pull request stands, all reviewers considered.
    ReviewStatus {
        Pending => "pending",
        Commented => "commented",
        ChangesRequested => "changes_requested",
        Approved => "approved",
    }
}

text_enum! {
    /// Where one reviewer stands.
    ReviewerState {
        Requested => "requested",
        Approved => "approved",
        ChangesRequested => "changes_requested",
        Commented => "commented",
        Dismissed => "dismissed",
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PullRequest {
    pub id: i64,
    pub number: i64,
    pub title: String,
    pub url: String,
    /// `None` once the author has deleted their GitHub account.
    pub author: Option<String>,
    pub state: PullRequestState,
    pub is_draft: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub closed_at: Option<DateTime<Utc>>,
    pub merged_at: Option<DateTime<Utc>>,
    pub head_branch: String,
    pub base_branch: String,
    pub labels: Vec<GitHubLabel>,
    pub requested_reviewers: Vec<RequestedReviewer>,
}

/// A label as it is on GitHub. The user's own labels are a different thing: see `customization.rs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GitHubLabel {
    pub name: String,
    /// Six hexadecimal digits, such as "d73a4a".
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RequestedReviewer {
    pub kind: ReviewerKind,
    pub login: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Review {
    pub id: i64,
    /// `None` once the reviewer has deleted their GitHub account.
    pub reviewer: Option<String>,
    pub is_bot: bool,
    pub state: ReviewState,
    pub submitted_at: Option<DateTime<Utc>>,
}

/// Something that happened on a pull request, as far as it tells whose turn it is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    pub kind: EventKind,
    pub at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EventKind {
    /// The review of this person was requested.
    Asked(String),
    /// This person wrote a comment or submitted a review.
    Wrote(String),
    /// There is something new to look at: a commit, or a draft that is ready now.
    Progress,
}

/// A request for review that was answered with comments, not with a submitted review.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    pub login: String,
    pub at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewerStatus {
    pub login: String,
    pub kind: ReviewerKind,
    pub is_bot: bool,
    pub state: ReviewerState,
    pub reviewed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewSummary {
    pub status: ReviewStatus,
    pub reviewers: Vec<ReviewerStatus>,
}

/// Whose turn it is. All false for drafts and for anything already closed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attention {
    pub waiting_for_review: bool,
    pub waiting_for_author: bool,
    pub waiting_for_me: bool,
}

impl Answer {
    /// It counts like a review that only comments.
    fn as_review(&self) -> Review {
        Review {
            id: 0,
            reviewer: Some(self.login.clone()),
            is_bot: false,
            state: ReviewState::Commented,
            submitted_at: Some(self.at),
        }
    }
}

/// GitHub's own stand-in for accounts that no longer exist.
const DELETED_ACCOUNT: &str = "ghost";

/// Who has answered a request for review with comments.
///
/// GitHub takes a reviewer off its list once they submit a review, but not when they only write
/// comments. So the last step decides. Their own comment answers the request. It is open again
/// when they are asked once more, when the author writes, and when there is something new.
pub fn answered_requests(pr: &PullRequest, events: &[Event]) -> Vec<Answer> {
    let people = pr
        .requested_reviewers
        .iter()
        .filter(|asked| asked.kind == ReviewerKind::User);
    let answer = |reviewer: &RequestedReviewer| {
        let is_reviewer = |login: &str| login.eq_ignore_ascii_case(&reviewer.login);
        let is_author = |login: &str| is_same_login(Some(login), pr.author.as_deref());
        let last = events
            .iter()
            .filter(|event| match &event.kind {
                EventKind::Asked(login) => is_reviewer(login),
                EventKind::Wrote(login) => is_reviewer(login) || is_author(login),
                EventKind::Progress => true,
            })
            .max_by_key(|event| event.at)?;
        let has_answered = matches!(&last.kind, EventKind::Wrote(login) if is_reviewer(login));
        has_answered.then(|| Answer {
            login: reviewer.login.clone(),
            at: last.at,
        })
    };
    people.filter_map(answer).collect()
}

/// Works out where each reviewer stands, and from that the pull request.
///
/// A reviewer's latest verdict counts: approve, request changes, or dismissed. A
/// later comment does not take a verdict back. Being asked again does, until it is
/// answered. The author's own reviews are replies, not reviews, so they never count.
pub fn review_summary(
    author: Option<&str>,
    requested: &[RequestedReviewer],
    answers: &[Answer],
    reviews: &[Review],
) -> ReviewSummary {
    let comments: Vec<Review> = answers.iter().map(Answer::as_review).collect();
    let mut submitted: Vec<&Review> = reviews
        .iter()
        .chain(&comments)
        .filter(|review| review.state != ReviewState::Pending)
        .filter(|review| !is_same_login(review.reviewer.as_deref(), author))
        .collect();
    submitted.sort_by_key(|review| (review.submitted_at, review.id));

    let mut reviewers: Vec<ReviewerStatus> = Vec::new();
    for review in submitted {
        let login = review.reviewer.as_deref().unwrap_or(DELETED_ACCOUNT);
        let state = match review.state {
            ReviewState::Approved => ReviewerState::Approved,
            ReviewState::ChangesRequested => ReviewerState::ChangesRequested,
            ReviewState::Dismissed => ReviewerState::Dismissed,
            ReviewState::Commented | ReviewState::Pending => ReviewerState::Commented,
        };
        match reviewers.iter_mut().find(|r| r.login.eq_ignore_ascii_case(login)) {
            Some(known) if state == ReviewerState::Commented && known.state != ReviewerState::Commented => {}
            Some(known) => {
                known.state = state;
                known.reviewed_at = review.submitted_at;
            }
            None => reviewers.push(ReviewerStatus {
                login: login.to_owned(),
                kind: ReviewerKind::User,
                is_bot: review.is_bot,
                state,
                reviewed_at: review.submitted_at,
            }),
        }
    }

    let is_open = |asked: &&RequestedReviewer| {
        let is_theirs = |answer: &Answer| answer.login.eq_ignore_ascii_case(&asked.login);
        asked.kind == ReviewerKind::Team || !answers.iter().any(is_theirs)
    };
    for asked in requested.iter().filter(is_open) {
        let known = reviewers
            .iter_mut()
            .find(|r| r.kind == asked.kind && r.login.eq_ignore_ascii_case(&asked.login));
        match known {
            Some(known) => known.state = ReviewerState::Requested,
            None => reviewers.push(ReviewerStatus {
                login: asked.login.clone(),
                kind: asked.kind,
                is_bot: false,
                state: ReviewerState::Requested,
                reviewed_at: None,
            }),
        }
    }

    let anyone = |state| reviewers.iter().any(|r| r.state == state);
    let status = if anyone(ReviewerState::ChangesRequested) {
        ReviewStatus::ChangesRequested
    } else if anyone(ReviewerState::Approved) {
        ReviewStatus::Approved
    } else if reviewers
        .iter()
        .any(|r| r.state == ReviewerState::Commented && !r.is_bot)
    {
        ReviewStatus::Commented
    } else {
        // Includes a review bot's comments: no person has looked yet.
        ReviewStatus::Pending
    };
    ReviewSummary { status, reviewers }
}

pub fn attention(pr: &PullRequest, summary: &ReviewSummary, me: Option<&str>) -> Attention {
    if pr.state != PullRequestState::Open || pr.is_draft {
        return Attention::default();
    }
    // GitHub's list of requested reviewers would be wrong here: it keeps those who have answered.
    let asked = || summary.reviewers.iter().filter(|r| r.state == ReviewerState::Requested);
    let someone_is_asked = asked().next().is_some();
    let waiting_for_author = match summary.status {
        ReviewStatus::ChangesRequested => true,
        ReviewStatus::Commented => !someone_is_asked,
        ReviewStatus::Pending | ReviewStatus::Approved => false,
    };
    let waiting_for_review = match summary.status {
        ReviewStatus::Pending => true,
        ReviewStatus::Commented => someone_is_asked,
        ReviewStatus::ChangesRequested | ReviewStatus::Approved => false,
    };
    // GitHub does not tell a read-only token who belongs to a team, so a request
    // to a team never counts as a request to me.
    let i_am_asked = asked().any(|r| r.kind == ReviewerKind::User && is_same_login(Some(&r.login), me));
    let i_am_the_author = is_same_login(pr.author.as_deref(), me);

    Attention {
        waiting_for_review,
        waiting_for_author,
        waiting_for_me: i_am_asked || (i_am_the_author && waiting_for_author),
    }
}

/// GitHub logins ignore case. Two unknown people are never the same person.
pub fn is_same_login(a: Option<&str>, b: Option<&str>) -> bool {
    matches!((a, b), (Some(a), Some(b)) if a.eq_ignore_ascii_case(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(hour: u32) -> DateTime<Utc> {
        format!("2026-12-01T{hour:02}:00:00Z").parse().unwrap()
    }

    fn review(id: i64, reviewer: &str, state: ReviewState) -> Review {
        Review {
            id,
            reviewer: Some(reviewer.into()),
            is_bot: false,
            state,
            submitted_at: Some(at(id as u32)),
        }
    }

    fn bot_review(id: i64, state: ReviewState) -> Review {
        Review {
            is_bot: true,
            ..review(id, "helper[bot]", state)
        }
    }

    fn user(login: &str) -> RequestedReviewer {
        RequestedReviewer {
            kind: ReviewerKind::User,
            login: login.into(),
        }
    }

    fn status(requested: &[RequestedReviewer], reviews: &[Review]) -> ReviewStatus {
        review_summary(Some("author"), requested, &[], reviews).status
    }

    fn state_of(login: &str, summary: &ReviewSummary) -> Option<ReviewerState> {
        summary.reviewers.iter().find(|r| r.login == login).map(|r| r.state)
    }

    fn pull_request(requested: &[RequestedReviewer]) -> PullRequest {
        PullRequest {
            id: 1,
            number: 12,
            title: "Add login".into(),
            url: "https://github.com/acme/api/pull/12".into(),
            author: Some("author".into()),
            state: PullRequestState::Open,
            is_draft: false,
            created_at: at(0),
            updated_at: at(9),
            closed_at: None,
            merged_at: None,
            head_branch: "login".into(),
            base_branch: "main".into(),
            labels: vec![],
            requested_reviewers: requested.to_vec(),
        }
    }

    fn attention_for(pr: &PullRequest, reviews: &[Review], me: &str) -> Attention {
        let summary = review_summary(pr.author.as_deref(), &pr.requested_reviewers, &[], reviews);
        attention(pr, &summary, Some(me))
    }

    fn asked(login: &str, hour: u32) -> Event {
        Event {
            kind: EventKind::Asked(login.into()),
            at: at(hour),
        }
    }

    fn wrote(login: &str, hour: u32) -> Event {
        Event {
            kind: EventKind::Wrote(login.into()),
            at: at(hour),
        }
    }

    fn progress(hour: u32) -> Event {
        Event {
            kind: EventKind::Progress,
            at: at(hour),
        }
    }

    /// Where a pull request stands on which nobody has submitted a review, but this happened.
    fn summary_after(pr: &PullRequest, events: &[Event]) -> ReviewSummary {
        let answers = answered_requests(pr, events);
        review_summary(pr.author.as_deref(), &pr.requested_reviewers, &answers, &[])
    }

    fn attention_after(pr: &PullRequest, events: &[Event], me: &str) -> Attention {
        attention(pr, &summary_after(pr, events), Some(me))
    }

    // Review status ---------------------------------------------------------

    #[test]
    fn no_reviews_is_pending() {
        assert_eq!(status(&[], &[]), ReviewStatus::Pending);
        assert_eq!(status(&[user("ana")], &[]), ReviewStatus::Pending);
    }

    #[test]
    fn an_approval_makes_it_approved_even_while_others_are_still_asked() {
        let reviews = [review(1, "ana", ReviewState::Approved)];
        assert_eq!(status(&[user("ben")], &reviews), ReviewStatus::Approved);
    }

    #[test]
    fn one_request_for_changes_outweighs_an_approval() {
        let reviews = [
            review(1, "ana", ReviewState::ChangesRequested),
            review(2, "ben", ReviewState::Approved),
        ];
        assert_eq!(status(&[], &reviews), ReviewStatus::ChangesRequested);
    }

    #[test]
    fn only_the_latest_verdict_of_a_reviewer_counts() {
        // Out of order on purpose: submission time decides, not position.
        let reviews = [
            review(2, "ana", ReviewState::Approved),
            review(1, "ana", ReviewState::ChangesRequested),
        ];
        assert_eq!(status(&[], &reviews), ReviewStatus::Approved);
    }

    #[test]
    fn later_comment_keeps_an_earlier_approval() {
        let reviews = [
            review(1, "ana", ReviewState::Approved),
            review(2, "ana", ReviewState::Commented),
        ];
        let summary = review_summary(Some("author"), &[], &[], &reviews);
        assert_eq!(summary.status, ReviewStatus::Approved);
        assert_eq!(state_of("ana", &summary), Some(ReviewerState::Approved));
        assert_eq!(summary.reviewers[0].reviewed_at, Some(at(1)));
    }

    #[test]
    fn dismissed_approval_no_longer_counts() {
        let reviews = [review(1, "ana", ReviewState::Dismissed)];
        let summary = review_summary(Some("author"), &[], &[], &reviews);
        assert_eq!(summary.status, ReviewStatus::Pending);
        assert_eq!(state_of("ana", &summary), Some(ReviewerState::Dismissed));
    }

    #[test]
    fn a_human_comment_without_a_verdict_is_commented() {
        let reviews = [review(1, "ana", ReviewState::Commented)];
        assert_eq!(status(&[], &reviews), ReviewStatus::Commented);
    }

    #[test]
    fn re_requested_reviewer_counts_as_pending_again() {
        let reviews = [review(1, "ana", ReviewState::ChangesRequested)];
        let summary = review_summary(Some("author"), &[user("ana")], &[], &reviews);
        assert_eq!(summary.status, ReviewStatus::Pending);
        assert_eq!(state_of("ana", &summary), Some(ReviewerState::Requested));
        assert_eq!(summary.reviewers.len(), 1, "one person, one entry");
    }

    #[test]
    fn the_authors_own_reviews_never_count() {
        let reviews = [review(1, "author", ReviewState::Commented)];
        let summary = review_summary(Some("author"), &[], &[], &reviews);
        assert_eq!(summary.status, ReviewStatus::Pending);
        assert!(summary.reviewers.is_empty());
    }

    #[test]
    fn bot_verdict_counts() {
        let reviews = [bot_review(1, ReviewState::ChangesRequested)];
        assert_eq!(status(&[], &reviews), ReviewStatus::ChangesRequested);
    }

    #[test]
    fn logins_match_case_insensitively() {
        let reviews = [
            review(1, "Ana", ReviewState::ChangesRequested),
            review(2, "ana", ReviewState::Approved),
            review(3, "AUTHOR", ReviewState::Commented),
        ];
        let summary = review_summary(Some("author"), &[], &[], &reviews);
        assert_eq!(summary.status, ReviewStatus::Approved);
        assert_eq!(summary.reviewers.len(), 1);
    }

    #[test]
    fn my_unsubmitted_review_is_ignored() {
        let draft = Review {
            submitted_at: None,
            ..review(1, "ana", ReviewState::Pending)
        };
        let summary = review_summary(Some("author"), &[], &[], &[draft]);
        assert_eq!(summary.status, ReviewStatus::Pending);
        assert!(summary.reviewers.is_empty());
    }

    #[test]
    fn a_review_from_a_deleted_account_still_counts() {
        let ghost = Review {
            reviewer: None,
            ..review(1, "x", ReviewState::Approved)
        };
        let summary = review_summary(None, &[], &[], &[ghost]);
        assert_eq!(summary.status, ReviewStatus::Approved);
        assert_eq!(summary.reviewers[0].login, "ghost");
    }

    #[test]
    fn requested_teams_are_listed_as_teams() {
        let team = RequestedReviewer {
            kind: ReviewerKind::Team,
            login: "Platform".into(),
        };
        let summary = review_summary(Some("author"), &[team], &[], &[]);
        assert_eq!(summary.reviewers[0].kind, ReviewerKind::Team);
        assert_eq!(summary.reviewers[0].state, ReviewerState::Requested);
    }

    // Requests that were answered with comments --------------------------------

    /// Who of ana and ben has answered. Both are asked to review what author opened.
    fn answered(events: &[Event]) -> Vec<Answer> {
        answered_requests(&pull_request(&[user("ana"), user("ben")]), events)
    }

    fn by_ana(hour: u32) -> Vec<Answer> {
        vec![Answer {
            login: "ana".into(),
            at: at(hour),
        }]
    }

    #[test]
    fn a_comment_answers_the_request() {
        assert_eq!(answered(&[asked("ana", 1), asked("ben", 1)]), []);
        assert_eq!(
            answered(&[asked("ana", 1), asked("ben", 1), wrote("ana", 2)]),
            by_ana(2)
        );
    }

    #[test]
    fn a_comment_from_before_the_request_answers_nothing() {
        assert_eq!(answered(&[wrote("ana", 1), asked("ana", 2)]), []);
    }

    #[test]
    fn the_request_is_open_again_once_the_author_does_something() {
        for next in [asked("ana", 3), wrote("author", 3), progress(3)] {
            let mut events = vec![asked("ana", 1), wrote("ana", 2), next.clone()];
            assert_eq!(answered(&events), [], "{next:?}");
            events.push(wrote("ana", 4));
            assert_eq!(answered(&events), by_ana(4), "{next:?}");
        }
    }

    #[test]
    fn what_others_do_does_not_open_it_again() {
        let events = [asked("ana", 1), wrote("ana", 2), wrote("zoe", 3), asked("ben", 4)];
        assert_eq!(answered(&events), by_ana(2));
    }

    #[test]
    fn the_time_decides_and_not_the_order() {
        let events = [wrote("ana", 5), progress(3), asked("ana", 1)];
        assert_eq!(answered(&events), by_ana(5));
    }

    #[test]
    fn answers_match_case_insensitively() {
        let events = [asked("Ana", 1), wrote("ANA", 2)];
        assert_eq!(answered(&events), by_ana(2));
        assert_eq!(answered(&[&events[..], &[wrote("AUTHOR", 3)]].concat()), []);
    }

    #[test]
    fn a_team_with_my_name_has_not_answered() {
        let team = RequestedReviewer {
            kind: ReviewerKind::Team,
            login: "ana".into(),
        };
        assert_eq!(answered_requests(&pull_request(&[team]), &[wrote("ana", 2)]), []);
    }

    #[test]
    fn an_answer_counts_like_a_review_that_only_comments() {
        let pr = pull_request(&[user("ana")]);
        let summary = summary_after(&pr, &[asked("ana", 1), wrote("ana", 2)]);
        assert_eq!(summary.status, ReviewStatus::Commented);
        assert_eq!(state_of("ana", &summary), Some(ReviewerState::Commented));
        assert_eq!(summary.reviewers[0].reviewed_at, Some(at(2)));
        assert_eq!(summary.reviewers.len(), 1, "one person, one entry");
    }

    #[test]
    fn an_answer_does_not_take_back_a_verdict() {
        let pr = pull_request(&[user("ana")]);
        let reviews = [review(1, "ana", ReviewState::ChangesRequested)];
        let answers = answered_requests(&pr, &[asked("ana", 2), wrote("ana", 3)]);
        let summary = review_summary(Some("author"), &pr.requested_reviewers, &answers, &reviews);
        assert_eq!(summary.status, ReviewStatus::ChangesRequested);
        assert_eq!(state_of("ana", &summary), Some(ReviewerState::ChangesRequested));
    }

    // Whose turn it is -------------------------------------------------------

    #[test]
    fn a_fresh_pr_waits_for_review() {
        let turn = attention_for(&pull_request(&[]), &[], "someone");
        assert_eq!(
            turn,
            Attention {
                waiting_for_review: true,
                ..Attention::default()
            }
        );
    }

    #[test]
    fn bot_comment_leaves_pr_waiting_for_review() {
        let reviews = [bot_review(1, ReviewState::Commented)];
        let turn = attention_for(&pull_request(&[]), &reviews, "author");
        assert!(turn.waiting_for_review);
        assert!(!turn.waiting_for_author);
        assert!(!turn.waiting_for_me);
    }

    #[test]
    fn requested_changes_wait_for_the_author() {
        let reviews = [review(1, "ana", ReviewState::ChangesRequested)];
        let pr = pull_request(&[user("ben")]);
        let turn = attention_for(&pr, &reviews, "author");
        assert!(turn.waiting_for_author);
        assert!(!turn.waiting_for_review);
        assert!(turn.waiting_for_me, "I am the author");
    }

    #[test]
    fn a_comment_waits_for_the_author_once_nobody_is_asked() {
        let reviews = [review(1, "ana", ReviewState::Commented)];
        assert!(attention_for(&pull_request(&[]), &reviews, "x").waiting_for_author);

        let still_asked = attention_for(&pull_request(&[user("ben")]), &reviews, "x");
        assert!(still_asked.waiting_for_review);
        assert!(!still_asked.waiting_for_author);
    }

    #[test]
    fn being_asked_for_a_review_waits_for_me() {
        let pr = pull_request(&[user("Me")]);
        assert!(attention_for(&pr, &[], "me").waiting_for_me);
        assert!(!attention_for(&pr, &[], "ben").waiting_for_me);
    }

    #[test]
    fn once_i_have_commented_it_waits_for_the_author() {
        let pr = pull_request(&[user("me")]);
        let events = [asked("me", 1), wrote("me", 2)];
        let turn = Attention {
            waiting_for_author: true,
            ..Attention::default()
        };
        assert_eq!(attention_after(&pr, &events, "me"), turn);
        assert!(attention_after(&pr, &events, "author").waiting_for_me);

        let answer = [&events[..], &[wrote("author", 3)]].concat();
        let turn = attention_after(&pr, &answer, "me");
        assert!(turn.waiting_for_me && turn.waiting_for_review);
        assert!(!attention_after(&pr, &answer, "author").waiting_for_me);
    }

    #[test]
    fn once_i_have_commented_it_waits_for_whoever_is_still_asked() {
        let pr = pull_request(&[user("me"), user("ben")]);
        let events = [asked("me", 1), asked("ben", 1), wrote("me", 2)];
        let turn = attention_after(&pr, &events, "me");
        assert!(turn.waiting_for_review);
        assert!(!turn.waiting_for_me);
        assert!(!turn.waiting_for_author);
        assert!(attention_after(&pr, &events, "ben").waiting_for_me);
    }

    #[test]
    fn my_turn_survives_somebody_elses_approval() {
        let reviews = [review(1, "ana", ReviewState::Approved)];
        let turn = attention_for(&pull_request(&[user("me")]), &reviews, "me");
        assert!(turn.waiting_for_me);
        assert!(!turn.waiting_for_review);
    }

    #[test]
    fn a_team_with_my_name_is_not_me() {
        let team = RequestedReviewer {
            kind: ReviewerKind::Team,
            login: "me".into(),
        };
        assert!(!attention_for(&pull_request(&[team]), &[], "me").waiting_for_me);
    }

    #[test]
    fn drafts_wait_for_nobody() {
        let pr = PullRequest {
            is_draft: true,
            ..pull_request(&[user("me")])
        };
        assert_eq!(attention_for(&pr, &[], "me"), Attention::default());
    }

    #[test]
    fn closed_prs_wait_for_nobody() {
        let pr = PullRequest {
            state: PullRequestState::Merged,
            ..pull_request(&[user("me")])
        };
        assert_eq!(attention_for(&pr, &[], "me"), Attention::default());
    }
}
