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
    pub requested_reviewers: Vec<RequestedReviewer>,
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

pub fn review_summary(
    _author: Option<&str>,
    _requested: &[RequestedReviewer],
    _reviews: &[Review],
) -> ReviewSummary {
    todo!()
}

pub fn attention(_pr: &PullRequest, _summary: &ReviewSummary, _me: Option<&str>) -> Attention {
    todo!()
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
        Review { is_bot: true, ..review(id, "helper[bot]", state) }
    }

    fn user(login: &str) -> RequestedReviewer {
        RequestedReviewer { kind: ReviewerKind::User, login: login.into() }
    }

    fn status(requested: &[RequestedReviewer], reviews: &[Review]) -> ReviewStatus {
        review_summary(Some("author"), requested, reviews).status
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
            requested_reviewers: requested.to_vec(),
        }
    }

    fn attention_for(pr: &PullRequest, reviews: &[Review], me: &str) -> Attention {
        let summary = review_summary(pr.author.as_deref(), &pr.requested_reviewers, reviews);
        attention(pr, &summary, Some(me))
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
        let summary = review_summary(Some("author"), &[], &reviews);
        assert_eq!(summary.status, ReviewStatus::Approved);
        assert_eq!(state_of("ana", &summary), Some(ReviewerState::Approved));
        assert_eq!(summary.reviewers[0].reviewed_at, Some(at(1)));
    }

    #[test]
    fn dismissed_approval_no_longer_counts() {
        let reviews = [review(1, "ana", ReviewState::Dismissed)];
        let summary = review_summary(Some("author"), &[], &reviews);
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
        let summary = review_summary(Some("author"), &[user("ana")], &reviews);
        assert_eq!(summary.status, ReviewStatus::Pending);
        assert_eq!(state_of("ana", &summary), Some(ReviewerState::Requested));
        assert_eq!(summary.reviewers.len(), 1, "one person, one entry");
    }

    #[test]
    fn the_authors_own_reviews_never_count() {
        let reviews = [review(1, "author", ReviewState::Commented)];
        let summary = review_summary(Some("author"), &[], &reviews);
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
        let summary = review_summary(Some("author"), &[], &reviews);
        assert_eq!(summary.status, ReviewStatus::Approved);
        assert_eq!(summary.reviewers.len(), 1);
    }

    #[test]
    fn my_unsubmitted_review_is_ignored() {
        let draft = Review { submitted_at: None, ..review(1, "ana", ReviewState::Pending) };
        let summary = review_summary(Some("author"), &[], &[draft]);
        assert_eq!(summary.status, ReviewStatus::Pending);
        assert!(summary.reviewers.is_empty());
    }

    #[test]
    fn a_review_from_a_deleted_account_still_counts() {
        let ghost = Review { reviewer: None, ..review(1, "x", ReviewState::Approved) };
        let summary = review_summary(None, &[], &[ghost]);
        assert_eq!(summary.status, ReviewStatus::Approved);
        assert_eq!(summary.reviewers[0].login, "ghost");
    }

    #[test]
    fn requested_teams_are_listed_as_teams() {
        let team = RequestedReviewer { kind: ReviewerKind::Team, login: "Platform".into() };
        let summary = review_summary(Some("author"), &[team], &[]);
        assert_eq!(summary.reviewers[0].kind, ReviewerKind::Team);
        assert_eq!(summary.reviewers[0].state, ReviewerState::Requested);
    }

    // Whose turn it is -------------------------------------------------------

    #[test]
    fn a_fresh_pr_waits_for_review() {
        let turn = attention_for(&pull_request(&[]), &[], "someone");
        assert_eq!(turn, Attention { waiting_for_review: true, ..Attention::default() });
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
    fn my_turn_survives_somebody_elses_approval() {
        let reviews = [review(1, "ana", ReviewState::Approved)];
        let turn = attention_for(&pull_request(&[user("me")]), &reviews, "me");
        assert!(turn.waiting_for_me);
        assert!(!turn.waiting_for_review);
    }

    #[test]
    fn a_team_with_my_name_is_not_me() {
        let team = RequestedReviewer { kind: ReviewerKind::Team, login: "me".into() };
        assert!(!attention_for(&pull_request(&[team]), &[], "me").waiting_for_me);
    }

    #[test]
    fn drafts_wait_for_nobody() {
        let pr = PullRequest { is_draft: true, ..pull_request(&[user("me")]) };
        assert_eq!(attention_for(&pr, &[], "me"), Attention::default());
    }

    #[test]
    fn closed_prs_wait_for_nobody() {
        let pr = PullRequest { state: PullRequestState::Merged, ..pull_request(&[user("me")]) };
        assert_eq!(attention_for(&pr, &[], "me"), Attention::default());
    }
}
