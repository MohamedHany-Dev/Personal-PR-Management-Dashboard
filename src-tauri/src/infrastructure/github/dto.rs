//! The parts of GitHub's JSON that PRFlow reads, and how they become its own types.

use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde::de::IgnoredAny;

use super::client::GitHubUser;
use crate::domain::error::Result;
use crate::domain::pull_request::{
    Event, EventKind, GitHubLabel, PullRequest, PullRequestState, RequestedReviewer, Review, ReviewState, ReviewerKind,
};
use crate::domain::repository::{AccessibleRepository, RepoRef};

#[derive(Deserialize)]
pub struct UserDto {
    id: i64,
    login: String,
    name: Option<String>,
}

impl From<UserDto> for GitHubUser {
    fn from(user: UserDto) -> Self {
        Self {
            id: user.id,
            login: user.login,
            name: user.name,
        }
    }
}

/// Someone mentioned by another object. GitHub sends `null` once the account is gone.
#[derive(Deserialize)]
pub struct AccountDto {
    login: String,
    avatar_url: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
}

impl AccountDto {
    fn is_bot(&self) -> bool {
        self.kind.as_deref() == Some("Bot")
    }

    /// The login, and where the picture is.
    fn avatar(&self) -> Option<(String, String)> {
        Some((self.login.clone(), self.avatar_url.clone()?))
    }
}

#[derive(Deserialize)]
struct TeamDto {
    name: String,
}

#[derive(Deserialize)]
struct LabelDto {
    name: String,
    color: Option<String>,
}

impl From<LabelDto> for GitHubLabel {
    fn from(label: LabelDto) -> Self {
        let is_color = |text: &String| text.len() == 6 && text.bytes().all(|byte| byte.is_ascii_hexdigit());
        Self {
            name: label.name,
            // It ends up in a style, so only a colour gets through. Anything else becomes a neutral gray.
            color: label
                .color
                .filter(is_color)
                .map_or("ededed".into(), |color| color.to_lowercase()),
        }
    }
}

#[derive(Deserialize)]
pub struct RepositoryDto {
    id: i64,
    name: String,
    owner: AccountDto,
    #[serde(default)]
    private: bool,
    #[serde(default)]
    archived: bool,
}

impl From<RepositoryDto> for AccessibleRepository {
    fn from(repository: RepositoryDto) -> Self {
        Self {
            id: repository.id,
            owner: repository.owner.login,
            name: repository.name,
            is_private: repository.private,
            is_archived: repository.archived,
        }
    }
}

#[derive(Deserialize)]
struct HeadDto {
    #[serde(rename = "ref")]
    branch: String,
}

#[derive(Deserialize)]
struct BaseDto {
    #[serde(rename = "ref")]
    branch: String,
    repo: RepositoryDto,
}

#[derive(Deserialize)]
pub struct PullRequestDto {
    id: i64,
    number: i64,
    title: String,
    html_url: String,
    state: String,
    #[serde(default)]
    draft: bool,
    user: Option<AccountDto>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    closed_at: Option<DateTime<Utc>>,
    merged_at: Option<DateTime<Utc>>,
    head: HeadDto,
    base: BaseDto,
    #[serde(default)]
    labels: Vec<LabelDto>,
    #[serde(default)]
    requested_reviewers: Vec<AccountDto>,
    #[serde(default)]
    requested_teams: Vec<TeamDto>,
}

impl PullRequestDto {
    pub fn has_changed_since(&self, moment: DateTime<Utc>) -> bool {
        self.updated_at >= moment
    }

    /// The repository this pull request belongs to, under its current name.
    pub fn repository(&self) -> Result<(i64, RepoRef)> {
        let repo = &self.base.repo;
        Ok((repo.id, RepoRef::new(&repo.owner.login, &repo.name)?))
    }

    pub fn avatars(&self) -> impl Iterator<Item = (String, String)> {
        let people = self.user.iter().chain(&self.requested_reviewers);
        people.filter_map(AccountDto::avatar)
    }
}

impl From<PullRequestDto> for PullRequest {
    fn from(pr: PullRequestDto) -> Self {
        let state = match (pr.merged_at, pr.state.as_str()) {
            (Some(_), _) => PullRequestState::Merged,
            (None, "open") => PullRequestState::Open,
            (None, _) => PullRequestState::Closed,
        };
        // Nobody waits on a bot, so a requested bot is left out.
        let people = pr.requested_reviewers.into_iter().filter(|account| !account.is_bot());
        let people = people.map(|account| RequestedReviewer {
            kind: ReviewerKind::User,
            login: account.login,
        });
        let teams = pr.requested_teams.into_iter();
        let teams = teams.map(|team| RequestedReviewer {
            kind: ReviewerKind::Team,
            login: team.name,
        });

        Self {
            id: pr.id,
            number: pr.number,
            title: pr.title,
            url: pr.html_url,
            author: pr.user.map(|user| user.login),
            state,
            is_draft: pr.draft,
            created_at: pr.created_at,
            updated_at: pr.updated_at,
            closed_at: pr.closed_at,
            merged_at: pr.merged_at,
            head_branch: pr.head.branch,
            base_branch: pr.base.branch,
            labels: pr.labels.into_iter().map(Into::into).collect(),
            requested_reviewers: people.chain(teams).collect(),
        }
    }
}

#[derive(Deserialize)]
pub struct ReviewDto {
    id: i64,
    user: Option<AccountDto>,
    state: String,
    submitted_at: Option<DateTime<Utc>>,
}

impl ReviewDto {
    pub fn avatar(&self) -> Option<(String, String)> {
        self.user.as_ref()?.avatar()
    }
}

impl From<ReviewDto> for Review {
    fn from(review: ReviewDto) -> Self {
        let state = match review.state.as_str() {
            "APPROVED" => ReviewState::Approved,
            "CHANGES_REQUESTED" => ReviewState::ChangesRequested,
            "DISMISSED" => ReviewState::Dismissed,
            "PENDING" => ReviewState::Pending,
            // "COMMENTED", and any state GitHub adds later: a review without a verdict we know.
            _ => ReviewState::Commented,
        };
        Self {
            id: review.id,
            is_bot: review.user.as_ref().is_some_and(AccountDto::is_bot),
            reviewer: review.user.map(|user| user.login),
            state,
            submitted_at: review.submitted_at,
        }
    }
}

/// An entry in the timeline of a pull request.
#[derive(Deserialize)]
#[serde(untagged)]
pub enum TimelineDto {
    Known(EventDto),
    /// One of the many other kinds, whatever its shape. Or one that lacks what counts: who wrote it,
    /// if the account is gone, or when, if a review is not submitted.
    Other(IgnoredAny),
}

/// The kinds of entries that tell whose turn it is.
#[derive(Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum EventDto {
    ReviewRequested {
        requested_reviewer: AccountDto,
        created_at: DateTime<Utc>,
    },
    Commented {
        user: AccountDto,
        created_at: DateTime<Utc>,
    },
    Reviewed {
        user: AccountDto,
        submitted_at: DateTime<Utc>,
    },
    Committed {
        committer: SignatureDto,
        parents: Vec<IgnoredAny>,
    },
    ReadyForReview {
        created_at: DateTime<Utc>,
    },
}

#[derive(Deserialize)]
pub struct SignatureDto {
    date: DateTime<Utc>,
}

impl TimelineDto {
    pub fn event(self) -> Option<Event> {
        let Self::Known(entry) = self else { return None };
        let (kind, at) = match entry {
            EventDto::ReviewRequested {
                requested_reviewer,
                created_at,
            } => (EventKind::Asked(requested_reviewer.login), created_at),
            EventDto::Commented { user, created_at } => (EventKind::Wrote(user.login), created_at),
            EventDto::Reviewed { user, submitted_at } => (EventKind::Wrote(user.login), submitted_at),
            // A merge brings in another branch, which is nothing new to review.
            EventDto::Committed { parents, .. } if parents.len() > 1 => return None,
            EventDto::Committed { committer, .. } => (EventKind::Progress, committer.date),
            EventDto::ReadyForReview { created_at } => (EventKind::Progress, created_at),
        };
        Some(Event { kind, at })
    }
}

/// The body GitHub sends with an error.
#[derive(Default, Deserialize)]
pub struct ErrorDto {
    pub message: String,
}
