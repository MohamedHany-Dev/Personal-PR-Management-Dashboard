use std::collections::BTreeSet;
use std::str::FromStr;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use chrono::{DateTime, TimeDelta, Utc};
use reqwest::header::{ACCEPT, ETAG, HeaderMap, IF_NONE_MATCH, LINK};
use reqwest::{Response, StatusCode};
use secrecy::{ExposeSecret, SecretString};
use serde::Serialize;
use serde::de::DeserializeOwned;
use url::Url;

use super::dto::{ErrorDto, PullRequestDto, RepositoryDto, ReviewDto, TimelineDto, UserDto};
use crate::domain::avatar::{self, AvatarUrls};
use crate::domain::error::{AppError, ErrorKind, Result};
use crate::domain::pull_request::{Event, PullRequest, Review};
use crate::domain::repository::{AccessibleRepositories, RepoRef};

pub const GITHUB_API: &str = "https://api.github.com/";

const API_VERSION: &str = "2026-03-10";
const PAGE_SIZE: &str = "100"; // the most GitHub allows

/// Pixels, in both directions. Twice as many as the largest place for a picture, for sharp screens.
const AVATAR_SIZE: &str = "80";
/// Bytes. GitHub accepts no larger ones either.
const LARGEST_AVATAR: usize = 1024 * 1024;
/// A sync waits for the pictures, but not for long.
const AVATAR_TIMEOUT: Duration = Duration::from_secs(5);

/// Pauses before the second and the third attempt.
const RETRY_DELAYS: [Duration; 2] = if cfg!(test) {
    [Duration::from_millis(1); 2]
} else {
    [Duration::from_millis(500), Duration::from_millis(1500)]
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitHubUser {
    pub id: i64,
    pub login: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimit {
    pub limit: u32,
    pub remaining: u32,
    pub reset_at: DateTime<Utc>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Listing {
    /// Nothing changed since the list that came with the given ETag.
    NotModified,
    Listed(PullRequestList),
}

#[derive(Debug, PartialEq, Eq)]
pub struct PullRequestList {
    pub pull_requests: Vec<PullRequest>,
    /// With it, the next request finds out whether anything in the list has changed.
    /// `None` when it could not tell.
    pub etag: Option<String>,
    /// The id and current name of the repository that answered, when the list says.
    pub repository: Option<(i64, RepoRef)>,
    pub avatar_urls: AvatarUrls,
}

#[derive(Debug, PartialEq, Eq)]
pub struct ReviewList {
    pub reviews: Vec<Review>,
    pub avatar_urls: AvatarUrls,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Avatar {
    /// Still the one that came with the given ETag.
    NotModified,
    /// No `image` for someone who never uploaded one.
    Found {
        image: Option<Vec<u8>>,
        etag: Option<String>,
    },
}

pub struct GitHubClient {
    http: reqwest::Client,
    base_url: Url,
    limits: Mutex<Limits>,
}

#[derive(Default)]
struct Limits {
    allowance: Option<RateLimit>,
    /// GitHub asked us to stay away until then.
    paused_until: Option<DateTime<Utc>>,
}

impl GitHubClient {
    pub fn new(base_url: Url) -> Result<Self> {
        let http = reqwest::Client::builder()
            .user_agent(concat!("PRFlow/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| AppError::new(ErrorKind::Internal, "PRFlow could not set up its connection to GitHub."))?;
        Ok(Self {
            http,
            base_url,
            limits: Mutex::default(),
        })
    }

    /// Who the token belongs to. Also the way to find out whether GitHub accepts it.
    pub async fn authenticated_user(&self, token: &SecretString) -> Result<GitHubUser> {
        *self.limits() = Limits::default(); // limits belong to a token, and this may be a new one
        let response = self.get(token, self.url(&["user"], &[]), None).await?;
        Ok(read::<UserDto>(response).await?.into())
    }

    /// Every repository the account can see, across all its organizations.
    pub async fn accessible_repositories(&self, token: &SecretString) -> Result<AccessibleRepositories> {
        let url = self.url(&["user", "repos"], &[("per_page", PAGE_SIZE), ("sort", "full_name")]);
        let mut left_out = BTreeSet::new(); // every page may name them
        let repositories: Vec<RepositoryDto> = self
            .get_pages(token, url, |headers| left_out.extend(organizations_left_out(headers)))
            .await?;
        Ok(AccessibleRepositories {
            repositories: repositories.into_iter().map(Into::into).collect(),
            organizations_left_out: left_out.len(),
        })
    }

    pub async fn open_pull_requests(
        &self,
        token: &SecretString,
        repo: &RepoRef,
        etag: Option<&str>,
    ) -> Result<Listing> {
        // Ordered by creation: an update while we are paging cannot move a pull
        // request from a page we have not read to one we have.
        let first = self.get(token, self.list_of("open", "created", repo), etag).await?;
        if first.status() == StatusCode::NOT_MODIFIED {
            return Ok(Listing::NotModified);
        }
        // A change on page two leaves page one untouched, so its ETag alone proves nothing about the rest.
        let is_whole = self.next_page(&first)?.is_none();
        let etag = etag_of(&first).filter(|_| is_whole);
        listing(self.pages(token, first, |_| true).await?, etag)
    }

    /// Those that were merged or closed, as far as anything happened to them since `since`.
    pub async fn closed_pull_requests(
        &self,
        token: &SecretString,
        repo: &RepoRef,
        since: DateTime<Utc>,
        etag: Option<&str>,
    ) -> Result<Listing> {
        // The latest change first: whatever is new is on page one, so its ETag speaks for all pages.
        let first = self.get(token, self.list_of("closed", "updated", repo), etag).await?;
        if first.status() == StatusCode::NOT_MODIFIED {
            return Ok(Listing::NotModified);
        }
        let etag = etag_of(&first);
        let is_new = |pr: &PullRequestDto| pr.has_changed_since(since);
        let mut found = self.pages(token, first, is_new).await?;
        found.retain(is_new);
        listing(found, etag)
    }

    pub async fn pull_request(&self, token: &SecretString, repo: &RepoRef, number: i64) -> Result<PullRequest> {
        let url = self.url(&["repos", repo.owner(), repo.name(), "pulls", &number.to_string()], &[]);
        let response = self.get(token, url, None).await?;
        Ok(read::<PullRequestDto>(response).await?.into())
    }

    pub async fn reviews(&self, token: &SecretString, repo: &RepoRef, number: i64) -> Result<ReviewList> {
        let path = [
            "repos",
            repo.owner(),
            repo.name(),
            "pulls",
            &number.to_string(),
            "reviews",
        ];
        let reviews: Vec<ReviewDto> = self.get_all(token, self.url(&path, &[("per_page", PAGE_SIZE)])).await?;
        Ok(ReviewList {
            avatar_urls: reviews.iter().filter_map(ReviewDto::avatar).collect(),
            reviews: reviews.into_iter().map(Into::into).collect(),
        })
    }

    /// What happened on a pull request so far, as far as it tells whose turn it is.
    pub async fn events(&self, token: &SecretString, repo: &RepoRef, number: i64) -> Result<Vec<Event>> {
        // GitHub keeps the timeline of a pull request among the issues. It takes no other permission.
        let path = [
            "repos",
            repo.owner(),
            repo.name(),
            "issues",
            &number.to_string(),
            "timeline",
        ];
        let entries: Vec<TimelineDto> = self.get_all(token, self.url(&path, &[("per_page", PAGE_SIZE)])).await?;
        Ok(entries.into_iter().filter_map(TimelineDto::event).collect())
    }

    /// Someone's picture, from the address GitHub gave for it. It takes no token to get one, so none
    /// goes along. Tried only once, because the next sync asks again.
    pub async fn avatar(&self, url: &str, etag: Option<&str>) -> Result<Avatar> {
        let mut url = self.avatar_address(url)?;
        url.query_pairs_mut().append_pair("s", AVATAR_SIZE);
        let mut request = self.http.get(url).timeout(AVATAR_TIMEOUT);
        if let Some(etag) = etag {
            request = request.header(IF_NONE_MATCH, etag);
        }
        let mut response = request.send().await.map_err(|_| offline())?;
        if response.status() == StatusCode::NOT_MODIFIED {
            return Ok(Avatar::NotModified);
        }

        let etag = etag_of(&response);
        let mut image = Vec::new();
        while let Some(part) = response.chunk().await.map_err(|_| offline())?
            && image.len() <= LARGEST_AVATAR
        {
            image.extend_from_slice(&part);
        }
        let is_picture = avatar::media_type(&image).is_some() && image.len() <= LARGEST_AVATAR;
        if !response.status().is_success() || !is_picture {
            return Err(AppError::new(ErrorKind::GithubUnavailable, "GitHub sent no picture."));
        }
        Ok(Avatar::Found {
            image: Some(image).filter(|image| !avatar::is_generated(image)),
            etag,
        })
    }

    /// What GitHub said last about how many requests are left.
    pub fn rate_limit(&self) -> Option<RateLimit> {
        self.limits().allowance
    }

    fn list_of(&self, state: &str, sort: &str, repo: &RepoRef) -> Url {
        let query = [
            ("state", state),
            ("sort", sort),
            ("direction", "desc"),
            ("per_page", PAGE_SIZE),
        ];
        self.url(&["repos", repo.owner(), repo.name(), "pulls"], &query)
    }

    /// The list that begins with this page, up to the first page whose last entry is not `wanted`.
    async fn pages(
        &self,
        token: &SecretString,
        first: Response,
        wanted: impl Fn(&PullRequestDto) -> bool,
    ) -> Result<Vec<PullRequestDto>> {
        let mut next = self.next_page(&first)?;
        let mut found: Vec<PullRequestDto> = read(first).await?;
        while let Some(url) = next.filter(|_| found.last().is_some_and(&wanted)) {
            let page = self.get(token, url, None).await?;
            next = self.next_page(&page)?;
            found.extend(read::<Vec<PullRequestDto>>(page).await?);
        }
        Ok(found)
    }

    async fn get_all<T: DeserializeOwned>(&self, token: &SecretString, first: Url) -> Result<Vec<T>> {
        self.get_pages(token, first, |_| ()).await
    }

    /// Reads a list to its end. `look` sees the headers of every page.
    async fn get_pages<T: DeserializeOwned>(
        &self,
        token: &SecretString,
        first: Url,
        mut look: impl FnMut(&HeaderMap),
    ) -> Result<Vec<T>> {
        let mut items = Vec::new();
        let mut next = Some(first);
        while let Some(url) = next {
            let response = self.get(token, url, None).await?;
            look(response.headers());
            next = self.next_page(&response)?;
            items.extend(read::<Vec<T>>(response).await?);
        }
        Ok(items)
    }

    /// One request, repeated a little later when the failure looks temporary.
    async fn get(&self, token: &SecretString, url: Url, etag: Option<&str>) -> Result<Response> {
        self.refuse_while_limited()?;
        let mut delays = RETRY_DELAYS.into_iter();
        loop {
            let mut request = self
                .http
                .get(url.clone())
                .bearer_auth(token.expose_secret()) // marked as sensitive, so it is never printed
                .header(ACCEPT, "application/vnd.github+json")
                .header("x-github-api-version", API_VERSION);
            if let Some(etag) = etag {
                request = request.header(IF_NONE_MATCH, etag);
            }
            let outcome = request.send().await;
            let is_temporary = outcome
                .as_ref()
                .map_or(true, |response| response.status().is_server_error());
            match delays.next() {
                Some(delay) if is_temporary => tokio::time::sleep(delay).await,
                _ => return self.check(outcome.map_err(|_| offline())?).await,
            }
        }
    }

    /// Lets successful answers through and explains the others.
    async fn check(&self, response: Response) -> Result<Response> {
        let status = response.status();
        if status != StatusCode::UNAUTHORIZED {
            // A refused token gets the allowance of anonymous requests, which is not ours.
            self.remember_allowance(response.headers());
        }
        if status.is_success() || status == StatusCode::NOT_MODIFIED {
            return Ok(response);
        }

        let headers = response.headers().clone();
        let reason = response.json::<ErrorDto>().await.unwrap_or_default().message;
        if let Some(until) = limited_until(status, &headers, &reason) {
            self.limits().paused_until = Some(until);
            return Err(rate_limited(until));
        }
        Err(match status {
            StatusCode::UNAUTHORIZED => AppError::new(
                ErrorKind::Unauthorized,
                "GitHub did not accept this token. It may be mistyped, expired or revoked.",
            ),
            StatusCode::FORBIDDEN if headers.contains_key("x-github-sso") => AppError::new(
                ErrorKind::Forbidden,
                "This organization uses single sign-on. Authorize the token for it on GitHub, then sync again.",
            ),
            StatusCode::FORBIDDEN => AppError::new(ErrorKind::Forbidden, with_reason("GitHub refused access", &reason)),
            StatusCode::NOT_FOUND => AppError::not_found(
                "GitHub cannot find this. It may have been deleted, or the token has no access to it.",
            ),
            StatusCode::UNPROCESSABLE_ENTITY => {
                AppError::validation(with_reason("GitHub could not process the request", &reason))
            }
            status if status.is_server_error() => AppError::new(
                ErrorKind::GithubUnavailable,
                format!("GitHub is having problems right now (error {}).", status.as_u16()),
            ),
            status => AppError::new(
                ErrorKind::Internal,
                with_reason(
                    &format!("GitHub sent an unexpected answer ({})", status.as_u16()),
                    &reason,
                ),
            ),
        })
    }

    /// Refuses everything but GitHub's own servers.
    fn avatar_address(&self, url: &str) -> Result<Url> {
        let is_github = |url: &Url| {
            let host = url.host_str().unwrap_or_default();
            url.origin() == self.base_url.origin()
                || (url.scheme() == "https" && host.ends_with(".githubusercontent.com"))
        };
        url.parse().ok().filter(is_github).ok_or_else(untrusted_address)
    }

    /// The address of the next page. Refuses any other host: the token goes along with the request.
    fn next_page(&self, response: &Response) -> Result<Option<Url>> {
        let Some(link) = response.headers().get(LINK).and_then(|value| value.to_str().ok()) else {
            return Ok(None);
        };
        // <https://api.github.com/...&page=2>; rel="next", <https://...>; rel="last"
        let next = link.split('<').skip(1).find_map(|part| {
            let (address, attributes) = part.split_once('>')?;
            attributes.contains("rel=\"next\"").then_some(address)
        });
        let Some(next) = next else { return Ok(None) };
        match next.parse::<Url>() {
            Ok(url) if url.origin() == self.base_url.origin() => Ok(Some(url)),
            _ => Err(untrusted_address()),
        }
    }

    fn refuse_while_limited(&self) -> Result<()> {
        let limits = self.limits();
        let exhausted = limits.allowance.filter(|a| a.remaining == 0).map(|a| a.reset_at);
        match exhausted.max(limits.paused_until) {
            Some(until) if until > Utc::now() => Err(rate_limited(until)),
            _ => Ok(()),
        }
    }

    fn remember_allowance(&self, headers: &HeaderMap) {
        if let (Some(limit), Some(remaining), Some(reset_at)) = (
            number(headers, "x-ratelimit-limit"),
            number(headers, "x-ratelimit-remaining"),
            number(headers, "x-ratelimit-reset").and_then(|seconds| DateTime::from_timestamp(seconds, 0)),
        ) {
            self.limits().allowance = Some(RateLimit {
                limit,
                remaining,
                reset_at,
            });
        }
    }

    fn limits(&self) -> MutexGuard<'_, Limits> {
        self.limits.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn url(&self, path: &[&str], query: &[(&str, &str)]) -> Url {
        let mut url = self.base_url.clone();
        url.path_segments_mut()
            .expect("the API address is an http address")
            .pop_if_empty()
            .extend(path);
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        url
    }
}

fn listing(found: Vec<PullRequestDto>, etag: Option<String>) -> Result<Listing> {
    Ok(Listing::Listed(PullRequestList {
        repository: found.first().map(PullRequestDto::repository).transpose()?,
        avatar_urls: found.iter().flat_map(PullRequestDto::avatars).collect(),
        pull_requests: found.into_iter().map(Into::into).collect(),
        etag,
    }))
}

async fn read<T: DeserializeOwned>(response: Response) -> Result<T> {
    response.json().await.map_err(|error| {
        if error.is_decode() {
            AppError::new(ErrorKind::Internal, "GitHub sent an answer PRFlow could not read.")
        } else {
            offline()
        }
    })
}

fn etag_of(response: &Response) -> Option<String> {
    let etag = response.headers().get(ETAG)?;
    etag.to_str().ok().map(str::to_owned)
}

/// The ids of the organizations GitHub left out of an answer, because the token is not authorized
/// for their single sign-on. The header reads `partial-results; organizations=21955855,20582480`.
fn organizations_left_out(headers: &HeaderMap) -> Vec<String> {
    let value = headers.get("x-github-sso").and_then(|value| value.to_str().ok());
    let (_, ids) = value
        .unwrap_or_default()
        .split_once("organizations=")
        .unwrap_or_default();
    ids.split(',')
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .collect()
}

/// When a 403 or 429 is about limits, the moment they end.
fn limited_until(status: StatusCode, headers: &HeaderMap, reason: &str) -> Option<DateTime<Utc>> {
    if !matches!(status, StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS) {
        return None;
    }
    if let Some(seconds) = number(headers, "retry-after") {
        return Some(Utc::now() + TimeDelta::seconds(seconds));
    }
    if number(headers, "x-ratelimit-remaining") == Some(0) {
        return number(headers, "x-ratelimit-reset").and_then(|seconds| DateTime::from_timestamp(seconds, 0));
    }
    let is_secondary_limit = status == StatusCode::TOO_MANY_REQUESTS || reason.contains("secondary rate limit");
    is_secondary_limit.then(|| Utc::now() + TimeDelta::minutes(1)) // the minimum GitHub asks for
}

fn number<T: FromStr>(headers: &HeaderMap, name: &str) -> Option<T> {
    headers.get(name)?.to_str().ok()?.trim().parse().ok()
}

fn rate_limited(until: DateTime<Utc>) -> AppError {
    AppError::new(ErrorKind::RateLimited, "GitHub's request limit is used up for now.").retry_at(until)
}

fn untrusted_address() -> AppError {
    AppError::new(
        ErrorKind::Internal,
        "GitHub pointed to an address PRFlow does not trust.",
    )
}

fn offline() -> AppError {
    AppError::new(
        ErrorKind::Offline,
        "PRFlow could not reach GitHub. Check your internet connection.",
    )
}

fn with_reason(what: &str, reason: &str) -> String {
    if reason.is_empty() {
        format!("{what}.")
    } else {
        format!("{what}: {reason}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;
    use crate::domain::pull_request::{
        EventKind, GitHubLabel, PullRequestState, RequestedReviewer, ReviewState, ReviewerKind,
    };
    use crate::test_support::{
        TOKEN, days_ago, merged_json, png, pull_request_json, repository_json, review_json, server_that_hangs_up, token,
    };
    use serde_json::json;
    use wiremock::matchers::{header, header_exists, method, path, query_param, query_param_is_missing};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn client(server: &MockServer) -> GitHubClient {
        GitHubClient::new(server.uri().parse().unwrap()).unwrap()
    }

    fn repo() -> RepoRef {
        RepoRef::new("acme", "api").unwrap()
    }

    fn ok(body: serde_json::Value) -> ResponseTemplate {
        ResponseTemplate::new(200).set_body_json(body)
    }

    fn user() -> ResponseTemplate {
        ok(json!({ "id": 7, "login": "mona", "name": "Mona Lisa", "type": "User" }))
    }

    async fn answer_user(server: &MockServer, response: ResponseTemplate) {
        Mock::given(path("/user")).respond_with(response).mount(server).await;
    }

    async fn requests(server: &MockServer) -> usize {
        server.received_requests().await.unwrap().len()
    }

    fn list(result: Listing) -> PullRequestList {
        match result {
            Listing::Listed(list) => list,
            Listing::NotModified => panic!("expected a list"),
        }
    }

    // Requests ---------------------------------------------------------------

    #[tokio::test]
    async fn sends_version_media_type_and_bearer_token() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/user"))
            .and(header("authorization", format!("Bearer {TOKEN}")))
            .and(header("accept", "application/vnd.github+json"))
            .and(header("x-github-api-version", "2026-03-10"))
            .and(header_exists("user-agent"))
            .respond_with(user())
            .mount(&server)
            .await;

        let found = client(&server).authenticated_user(&token()).await.unwrap();
        assert_eq!(
            found,
            GitHubUser {
                id: 7,
                login: "mona".into(),
                name: Some("Mona Lisa".into())
            }
        );
    }

    #[tokio::test]
    async fn follows_next_links_until_the_last_page() {
        let server = MockServer::start().await;
        let next = format!(
            "<{}/user/repos?per_page=100&page=2>; rel=\"next\", <{0}/user/repos?page=2>; rel=\"last\"",
            server.uri()
        );
        Mock::given(path("/user/repos"))
            .and(query_param("per_page", "100"))
            .and(query_param_is_missing("page"))
            .respond_with(ok(json!([repository_json(1, "acme", "api")])).insert_header("link", next))
            .mount(&server)
            .await;
        Mock::given(path("/user/repos"))
            .and(query_param("page", "2"))
            .respond_with(ok(json!([repository_json(2, "acme", "web")])))
            .mount(&server)
            .await;

        let found = client(&server).accessible_repositories(&token()).await.unwrap();
        let names: Vec<&str> = found.repositories.iter().map(|r| r.name.as_str()).collect();
        assert_eq!(names, ["api", "web"]);
        assert_eq!(found.organizations_left_out, 0);
    }

    #[tokio::test]
    async fn counts_the_organizations_left_out_because_of_single_sign_on() {
        let server = MockServer::start().await;
        let next = format!("<{}/user/repos?page=2>; rel=\"next\"", server.uri());
        Mock::given(path("/user/repos"))
            .and(query_param_is_missing("page"))
            .respond_with(
                ok(json!([repository_json(1, "acme", "api")]))
                    .insert_header("link", next)
                    .insert_header("x-github-sso", "partial-results; organizations=21955855,20582480"),
            )
            .mount(&server)
            .await;
        Mock::given(path("/user/repos"))
            .and(query_param("page", "2"))
            .respond_with(
                ok(json!([repository_json(2, "acme", "web")]))
                    .insert_header("x-github-sso", "partial-results; organizations=20582480, 77"),
            )
            .mount(&server)
            .await;

        let found = client(&server).accessible_repositories(&token()).await.unwrap();
        assert_eq!(found.repositories.len(), 2);
        assert_eq!(found.organizations_left_out, 3);
    }

    #[tokio::test]
    async fn never_sends_the_token_to_another_host() {
        let server = MockServer::start().await;
        let stranger = MockServer::start().await;
        let next = format!("<{}/user/repos?page=2>; rel=\"next\"", stranger.uri());
        Mock::given(path("/user/repos"))
            .respond_with(ok(json!([])).insert_header("link", next))
            .mount(&server)
            .await;

        let error = client(&server).accessible_repositories(&token()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Internal);
        assert_eq!(requests(&stranger).await, 0);
    }

    // Errors -----------------------------------------------------------------

    #[tokio::test]
    async fn maps_401_to_unauthorized_without_retrying() {
        let server = MockServer::start().await;
        answer_user(
            &server,
            ResponseTemplate::new(401).set_body_json(json!({ "message": "Bad credentials" })),
        )
        .await;

        let error = client(&server).authenticated_user(&token()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Unauthorized);
        assert_eq!(requests(&server).await, 1);
    }

    #[tokio::test]
    async fn maps_404_to_not_found() {
        let server = MockServer::start().await; // answers 404 to everything
        let error = client(&server)
            .open_pull_requests(&token(), &repo(), None)
            .await
            .unwrap_err();
        assert_eq!(error.kind, ErrorKind::NotFound);
    }

    #[tokio::test]
    async fn maps_422_to_validation_with_githubs_reason() {
        let server = MockServer::start().await;
        answer_user(
            &server,
            ResponseTemplate::new(422).set_body_json(json!({ "message": "Validation Failed" })),
        )
        .await;
        let error = client(&server).authenticated_user(&token()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Validation);
        assert!(error.message.contains("Validation Failed"), "{}", error.message);
    }

    #[tokio::test]
    async fn explains_sso_from_the_403_header() {
        let server = MockServer::start().await;
        let response = ResponseTemplate::new(403)
            .insert_header("x-github-sso", "required; url=https://github.com/orgs/acme/sso")
            .insert_header("x-ratelimit-remaining", "4000")
            .set_body_json(json!({ "message": "Resource protected by organization SAML enforcement." }));
        answer_user(&server, response).await;

        let error = client(&server).authenticated_user(&token()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Forbidden);
        assert!(error.message.contains("single sign-on"), "{}", error.message);
    }

    #[tokio::test]
    async fn a_plain_403_carries_githubs_reason() {
        let server = MockServer::start().await;
        let body = json!({ "message": "Resource not accessible by personal access token" });
        answer_user(&server, ResponseTemplate::new(403).set_body_json(body)).await;

        let error = client(&server).authenticated_user(&token()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Forbidden);
        assert!(
            error.message.contains("not accessible by personal access token"),
            "{}",
            error.message
        );
    }

    #[tokio::test]
    async fn retries_502_then_succeeds() {
        let server = MockServer::start().await;
        Mock::given(path("/user"))
            .respond_with(ResponseTemplate::new(502))
            .up_to_n_times(2)
            .mount(&server)
            .await;
        answer_user(&server, user()).await;

        assert_eq!(
            client(&server).authenticated_user(&token()).await.unwrap().login,
            "mona"
        );
        assert_eq!(requests(&server).await, 3);
    }

    #[tokio::test]
    async fn gives_up_after_three_attempts() {
        let server = MockServer::start().await;
        answer_user(&server, ResponseTemplate::new(503)).await;

        let error = client(&server).authenticated_user(&token()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::GithubUnavailable);
        assert_eq!(requests(&server).await, 3);
    }

    #[tokio::test]
    async fn a_dropped_connection_is_offline() {
        let address = server_that_hangs_up().await;
        let client = GitHubClient::new(address.parse().unwrap()).unwrap();
        let error = client.authenticated_user(&token()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Offline);
        let error = client.avatar(&format!("{address}/u/7"), None).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Offline);
    }

    #[tokio::test]
    async fn an_unreadable_answer_is_an_internal_error() {
        let server = MockServer::start().await;
        answer_user(
            &server,
            ResponseTemplate::new(200).set_body_string("<html>Sign in to Wi-Fi</html>"),
        )
        .await;
        let error = client(&server).authenticated_user(&token()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Internal);
    }

    // Rate limits ------------------------------------------------------------

    fn exhausted(reset_at: DateTime<Utc>) -> ResponseTemplate {
        ResponseTemplate::new(403)
            .insert_header("x-ratelimit-limit", "5000")
            .insert_header("x-ratelimit-remaining", "0")
            .insert_header("x-ratelimit-reset", reset_at.timestamp().to_string())
            .set_body_json(json!({ "message": "API rate limit exceeded for user ID 7." }))
    }

    #[tokio::test]
    async fn exhausted_limit_reports_when_it_resets_and_stops_calling_github() {
        let server = MockServer::start().await;
        let reset_at = DateTime::from_timestamp(Utc::now().timestamp() + 600, 0).unwrap();
        Mock::given(path("/repos/acme/api/pulls"))
            .respond_with(exhausted(reset_at))
            .mount(&server)
            .await;
        let client = client(&server);

        for _ in 0..2 {
            let error = client.open_pull_requests(&token(), &repo(), None).await.unwrap_err();
            assert_eq!(error.kind, ErrorKind::RateLimited);
            assert_eq!(error.retry_at, Some(reset_at));
        }
        assert_eq!(requests(&server).await, 1, "the second call must not reach GitHub");
    }

    #[tokio::test]
    async fn calls_github_again_once_the_limit_has_reset() {
        let server = MockServer::start().await;
        let past = Utc::now() - chrono::Duration::seconds(5);
        Mock::given(path("/repos/acme/api/pulls"))
            .respond_with(exhausted(past))
            .up_to_n_times(1)
            .mount(&server)
            .await;
        Mock::given(path("/repos/acme/api/pulls"))
            .respond_with(ok(json!([])))
            .mount(&server)
            .await;
        let client = client(&server);

        client.open_pull_requests(&token(), &repo(), None).await.unwrap_err();
        client.open_pull_requests(&token(), &repo(), None).await.unwrap();
    }

    #[tokio::test]
    async fn retry_after_is_honoured() {
        let server = MockServer::start().await;
        let response = ResponseTemplate::new(429)
            .insert_header("retry-after", "120")
            .set_body_json(json!({ "message": "You have exceeded a secondary rate limit." }));
        Mock::given(path("/repos/acme/api/pulls"))
            .respond_with(response)
            .mount(&server)
            .await;
        let client = client(&server);

        let error = client.open_pull_requests(&token(), &repo(), None).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::RateLimited);
        let wait = (error.retry_at.unwrap() - Utc::now()).num_seconds();
        assert!((115..=120).contains(&wait), "waits {wait}s");

        client.open_pull_requests(&token(), &repo(), None).await.unwrap_err();
        assert_eq!(requests(&server).await, 1);
    }

    #[tokio::test]
    async fn a_new_token_is_checked_even_if_the_old_one_ran_out() {
        let server = MockServer::start().await;
        let later = Utc::now() + chrono::Duration::seconds(600);
        Mock::given(path("/repos/acme/api/pulls"))
            .respond_with(exhausted(later))
            .mount(&server)
            .await;
        answer_user(&server, user()).await;
        let client = client(&server);

        client.open_pull_requests(&token(), &repo(), None).await.unwrap_err();
        client.authenticated_user(&token()).await.unwrap();
    }

    #[tokio::test]
    async fn reports_the_remaining_allowance() {
        let server = MockServer::start().await;
        let response = user()
            .insert_header("x-ratelimit-limit", "5000")
            .insert_header("x-ratelimit-remaining", "4987")
            .insert_header("x-ratelimit-reset", "1798761600");
        answer_user(&server, response).await;
        let client = client(&server);
        assert_eq!(client.rate_limit(), None);

        client.authenticated_user(&token()).await.unwrap();
        let expected = RateLimit {
            limit: 5000,
            remaining: 4987,
            reset_at: "2027-01-01T00:00:00Z".parse().unwrap(),
        };
        assert_eq!(client.rate_limit(), Some(expected));
    }

    // Pull requests ----------------------------------------------------------

    #[tokio::test]
    async fn sends_etag_and_reports_not_modified() {
        let server = MockServer::start().await;
        Mock::given(path("/repos/acme/api/pulls"))
            .and(header("if-none-match", "\"abc\""))
            .respond_with(ResponseTemplate::new(304))
            .mount(&server)
            .await;
        let result = client(&server)
            .open_pull_requests(&token(), &repo(), Some("\"abc\""))
            .await
            .unwrap();
        assert_eq!(result, Listing::NotModified);
    }

    #[tokio::test]
    async fn asks_for_open_pull_requests_and_keeps_the_etag() {
        let server = MockServer::start().await;
        Mock::given(path("/repos/acme/api/pulls"))
            .and(query_param("state", "open"))
            .and(query_param("per_page", "100"))
            .respond_with(ok(json!([pull_request_json(12)])).insert_header("etag", "\"v1\""))
            .mount(&server)
            .await;

        let found = list(
            client(&server)
                .open_pull_requests(&token(), &repo(), None)
                .await
                .unwrap(),
        );
        assert_eq!(found.etag.as_deref(), Some("\"v1\""));
        assert_eq!(found.repository, Some((1, repo())));
        assert_eq!(found.pull_requests.len(), 1);
    }

    #[tokio::test]
    async fn keeps_no_etag_for_a_multi_page_list() {
        let server = MockServer::start().await;
        let next = format!("<{}/repos/acme/api/pulls?page=2>; rel=\"next\"", server.uri());
        Mock::given(path("/repos/acme/api/pulls"))
            .and(query_param_is_missing("page"))
            .respond_with(
                ok(json!([pull_request_json(12)]))
                    .insert_header("etag", "\"v1\"")
                    .insert_header("link", next),
            )
            .mount(&server)
            .await;
        Mock::given(path("/repos/acme/api/pulls"))
            .and(query_param("page", "2"))
            .respond_with(ok(json!([pull_request_json(11)])))
            .mount(&server)
            .await;

        let found = list(
            client(&server)
                .open_pull_requests(&token(), &repo(), None)
                .await
                .unwrap(),
        );
        assert_eq!(
            found.pull_requests.iter().map(|p| p.number).collect::<Vec<_>>(),
            [12, 11]
        );
        assert_eq!(found.etag, None);
    }

    /// The pull requests that are no longer open, on three pages. The last one must not be asked for.
    async fn answer_closed(server: &MockServer) {
        let pages = [
            json!([merged_json(9, 1), merged_json(8, 5)]),
            json!([merged_json(7, 9), merged_json(6, 40)]),
        ];
        for (page, body) in (1..).zip(pages) {
            let next = format!(
                "<{}/repos/acme/api/pulls?page={}>; rel=\"next\"",
                server.uri(),
                page + 1
            );
            let answer = ok(body)
                .insert_header("link", next)
                .insert_header("etag", format!("\"page {page}\""));
            let at = Mock::given(path("/repos/acme/api/pulls"));
            let at = if page == 1 {
                at.and(query_param("state", "closed"))
                    .and(query_param("sort", "updated"))
                    .and(query_param("direction", "desc"))
                    .and(query_param("per_page", "100"))
            } else {
                at.and(query_param("page", page.to_string()))
            };
            at.respond_with(answer).mount(server).await;
        }
    }

    #[tokio::test]
    async fn reads_closed_pull_requests_only_as_far_back_as_asked() {
        let server = MockServer::start().await;
        answer_closed(&server).await;

        let found = client(&server)
            .closed_pull_requests(&token(), &repo(), days_ago(20), None)
            .await;
        let found = list(found.unwrap());
        let numbers: Vec<i64> = found.pull_requests.iter().map(|p| p.number).collect();
        assert_eq!(numbers, [9, 8, 7]);
        assert_eq!(found.pull_requests[0].state, PullRequestState::Merged);
        assert_eq!(found.repository, Some((1, repo())));
        assert_eq!(requests(&server).await, 2);
    }

    #[tokio::test]
    async fn one_page_of_closed_pull_requests_tells_whether_anything_is_new() {
        let server = MockServer::start().await;
        answer_closed(&server).await;
        let read = async |etag: Option<&'static str>| {
            let client = client(&server);
            client.closed_pull_requests(&token(), &repo(), days_ago(3), etag).await
        };
        // Whatever happens to one of them moves it to the top of the first page.
        assert_eq!(list(read(None).await.unwrap()).etag.as_deref(), Some("\"page 1\""));
        assert_eq!(requests(&server).await, 1);

        Mock::given(header("if-none-match", "\"page 1\""))
            .respond_with(ResponseTemplate::new(304))
            .with_priority(1)
            .mount(&server)
            .await;
        assert_eq!(read(Some("\"page 1\"")).await.unwrap(), Listing::NotModified);
    }

    #[tokio::test]
    async fn maps_every_field_of_a_pull_request() {
        let server = MockServer::start().await;
        let mut body = pull_request_json(12);
        body["requested_reviewers"] = json!([
            { "id": 8, "login": "ana", "type": "User" },
            { "id": 9, "login": "Copilot", "type": "Bot" }
        ]);
        body["requested_teams"] = json!([{ "id": 3, "name": "Platform", "slug": "platform" }]);
        body["labels"] = json!([
            { "id": 1, "node_id": "LA_1", "name": "bug", "color": "D73A4A", "default": true, "description": null },
            { "id": 2, "name": "odd", "color": "red;}" },
            { "id": 3, "name": "plain", "color": null }
        ]);
        body["draft"] = json!(true);
        body["state"] = json!("closed");
        body["closed_at"] = json!("2026-12-05T10:00:00Z");
        body["merged_at"] = json!("2026-12-05T10:00:00Z");
        Mock::given(path("/repos/acme/api/pulls/12"))
            .respond_with(ok(body))
            .mount(&server)
            .await;

        let pr = client(&server).pull_request(&token(), &repo(), 12).await.unwrap();
        assert_eq!(
            pr,
            PullRequest {
                id: 1012,
                number: 12,
                title: "Pull request 12".into(),
                url: "https://github.com/acme/api/pull/12".into(),
                author: Some("mona".into()),
                state: PullRequestState::Merged,
                is_draft: true,
                created_at: "2026-12-01T09:00:00Z".parse().unwrap(),
                updated_at: "2026-12-02T09:00:00Z".parse().unwrap(),
                closed_at: Some("2026-12-05T10:00:00Z".parse().unwrap()),
                merged_at: Some("2026-12-05T10:00:00Z".parse().unwrap()),
                head_branch: "feature-12".into(),
                base_branch: "main".into(),
                // The colour ends up in a style, so anything else becomes a neutral gray.
                labels: [("bug", "d73a4a"), ("odd", "ededed"), ("plain", "ededed")]
                    .map(|(name, color)| GitHubLabel {
                        name: name.into(),
                        color: color.into(),
                    })
                    .into(),
                // Nobody waits on a bot, so the requested bot is left out.
                requested_reviewers: vec![
                    RequestedReviewer {
                        kind: ReviewerKind::User,
                        login: "ana".into()
                    },
                    RequestedReviewer {
                        kind: ReviewerKind::Team,
                        login: "Platform".into()
                    },
                ],
            }
        );
    }

    #[tokio::test]
    async fn accepts_deleted_accounts() {
        let server = MockServer::start().await;
        let mut pr = pull_request_json(12);
        pr["user"] = json!(null);
        let mut review = review_json(1, "ana", "APPROVED");
        review["user"] = json!(null);
        Mock::given(path("/repos/acme/api/pulls/12"))
            .respond_with(ok(pr))
            .mount(&server)
            .await;
        Mock::given(path("/repos/acme/api/pulls/12/reviews"))
            .respond_with(ok(json!([review])))
            .mount(&server)
            .await;
        let client = client(&server);

        assert_eq!(client.pull_request(&token(), &repo(), 12).await.unwrap().author, None);
        let found = client.reviews(&token(), &repo(), 12).await.unwrap();
        assert_eq!(found.reviews[0].reviewer, None);
        assert_eq!(found.avatar_urls, AvatarUrls::new());
    }

    #[tokio::test]
    async fn reads_review_states_including_ones_added_later() {
        let server = MockServer::start().await;
        let mut bot = review_json(3, "helper[bot]", "COMMENTED");
        bot["user"]["type"] = json!("Bot");
        let mut draft = review_json(4, "mona", "PENDING");
        draft.as_object_mut().unwrap().remove("submitted_at");
        let body = json!([
            review_json(1, "ana", "APPROVED"),
            review_json(2, "ben", "CHANGES_REQUESTED"),
            bot,
            draft,
            review_json(5, "eve", "DISMISSED"),
            review_json(6, "zoe", "SOMETHING_NEW"),
        ]);
        Mock::given(path("/repos/acme/api/pulls/12/reviews"))
            .and(query_param("per_page", "100"))
            .respond_with(ok(body))
            .mount(&server)
            .await;

        let reviews = client(&server).reviews(&token(), &repo(), 12).await.unwrap().reviews;
        let states: Vec<_> = reviews.iter().map(|r| r.state).collect();
        assert_eq!(
            states,
            [
                ReviewState::Approved,
                ReviewState::ChangesRequested,
                ReviewState::Commented,
                ReviewState::Pending,
                ReviewState::Dismissed,
                ReviewState::Commented,
            ]
        );
        assert_eq!(reviews.iter().filter(|r| r.is_bot).count(), 1);
        assert_eq!(reviews[3].submitted_at, None);
    }

    #[tokio::test]
    async fn reads_who_was_asked_who_wrote_and_what_is_new() {
        let server = MockServer::start().await;
        let ana = json!({ "id": 5, "login": "ana", "type": "User" });
        let commit = |date: &str, parents: serde_json::Value| {
            let git = json!({ "name": "Mona", "email": "mona@example.com", "date": date });
            json!({ "event": "committed", "sha": "aaa", "author": git, "committer": git, "message": "x", "parents": parents })
        };
        let first = json!([
            commit("2026-12-01T01:00:00Z", json!([{ "sha": "bbb" }])),
            { "event": "review_requested", "requested_reviewer": ana, "actor": ana, "created_at": "2026-12-01T02:00:00Z" },
            { "event": "review_requested", "requested_team": { "name": "Platform" }, "created_at": "2026-12-01T02:00:00Z" },
            { "event": "commented", "user": ana, "actor": ana, "body": "Why?", "created_at": "2026-12-01T03:00:00Z" },
            { "event": "commented", "user": null, "body": "By a deleted account", "created_at": "2026-12-01T03:00:00Z" },
        ]);
        let second = json!([
            { "event": "reviewed", "user": ana, "state": "commented", "submitted_at": "2026-12-01T04:00:00Z" },
            { "event": "reviewed", "user": ana, "state": "pending" }, // begun, but not submitted
            commit("2026-12-01T05:00:00Z", json!([{ "sha": "aaa" }, { "sha": "ccc" }])), // only merges the other branch
            { "event": "ready_for_review", "actor": ana, "created_at": "2026-12-01T06:00:00Z" },
            { "event": "labeled", "actor": ana, "label": { "name": "bug" }, "created_at": "2026-12-01T07:00:00Z" },
            { "event": "added_later", "user": "in another shape", "created_at": "2026-12-01T07:00:00Z" },
            { "without": "a kind" },
        ]);
        let next = format!(
            "<{}/repos/acme/api/issues/12/timeline?page=2>; rel=\"next\"",
            server.uri()
        );
        Mock::given(path("/repos/acme/api/issues/12/timeline"))
            .and(query_param("per_page", "100"))
            .respond_with(ok(first).insert_header("link", next))
            .mount(&server)
            .await;
        Mock::given(path("/repos/acme/api/issues/12/timeline"))
            .and(query_param("page", "2"))
            .respond_with(ok(second))
            .mount(&server)
            .await;

        let events = client(&server).events(&token(), &repo(), 12).await.unwrap();
        let at = |hour: u32| format!("2026-12-01T{hour:02}:00:00Z").parse().unwrap();
        let expected = [
            (EventKind::Progress, at(1)),
            (EventKind::Asked("ana".into()), at(2)),
            (EventKind::Wrote("ana".into()), at(3)),
            (EventKind::Wrote("ana".into()), at(4)),
            (EventKind::Progress, at(6)),
        ];
        assert_eq!(events, expected.map(|(kind, at)| Event { kind, at }));
    }

    // Pictures ---------------------------------------------------------------

    fn person(login: &str, avatar_url: &str) -> serde_json::Value {
        json!({ "id": 1, "login": login, "type": "User", "avatar_url": avatar_url })
    }

    fn urls<const N: usize>(expected: [(&str, &str); N]) -> AvatarUrls {
        expected.map(|(login, url)| (login.into(), url.into())).into()
    }

    #[tokio::test]
    async fn says_where_the_pictures_of_authors_and_reviewers_are() {
        let server = MockServer::start().await;
        let mut first = pull_request_json(12);
        first["user"] = person("mona", "https://pictures/mona");
        first["requested_reviewers"] =
            json!([person("ana", "https://pictures/ana"), { "login": "new", "type": "User" }]);
        first["requested_teams"] = json!([{ "id": 3, "name": "Platform", "slug": "platform" }]);
        let mut second = pull_request_json(13);
        second["user"] = json!(null); // a deleted account
        let mut third = pull_request_json(14);
        third["user"] = person("mona", "https://pictures/mona");
        Mock::given(path("/repos/acme/api/pulls"))
            .respond_with(ok(json!([first, second, third])))
            .mount(&server)
            .await;
        let mut review = review_json(1, "ben", "APPROVED");
        review["user"] = person("ben", "https://pictures/ben");
        Mock::given(path("/repos/acme/api/pulls/12/reviews"))
            .respond_with(ok(json!([review])))
            .mount(&server)
            .await;
        let client = client(&server);

        let found = list(client.open_pull_requests(&token(), &repo(), None).await.unwrap());
        assert_eq!(
            found.avatar_urls,
            urls([("ana", "https://pictures/ana"), ("mona", "https://pictures/mona")])
        );
        let found = client.reviews(&token(), &repo(), 12).await.unwrap();
        assert_eq!(found.avatar_urls, urls([("ben", "https://pictures/ben")]));
    }

    /// Answers with this at the address the tests use for a picture.
    async fn answer_avatar(server: &MockServer, response: ResponseTemplate) -> String {
        Mock::given(path("/u/7")).respond_with(response).mount(server).await;
        format!("{}/u/7?v=4", server.uri())
    }

    fn picture(bytes: Vec<u8>) -> ResponseTemplate {
        ResponseTemplate::new(200)
            .set_body_raw(bytes, "image/png")
            .insert_header("etag", "\"p1\"")
    }

    #[tokio::test]
    async fn downloads_a_small_picture_without_showing_the_token() {
        let server = MockServer::start().await;
        let url = answer_avatar(&server, picture(png(80))).await;

        let found = client(&server).avatar(&url, None).await.unwrap();
        assert_eq!(
            found,
            Avatar::Found {
                image: Some(png(80)),
                etag: Some("\"p1\"".into())
            }
        );
        let request = &server.received_requests().await.unwrap()[0];
        assert_eq!(request.url.query(), Some("v=4&s=80"));
        assert!(!request.headers.contains_key("authorization"));
    }

    #[tokio::test]
    async fn a_picture_that_is_still_the_same_is_not_sent_again() {
        let server = MockServer::start().await;
        Mock::given(path("/u/7"))
            .and(header("if-none-match", "\"p1\""))
            .respond_with(ResponseTemplate::new(304))
            .mount(&server)
            .await;
        let url = format!("{}/u/7?v=4", server.uri());
        assert_eq!(
            client(&server).avatar(&url, Some("\"p1\"")).await.unwrap(),
            Avatar::NotModified
        );
    }

    #[tokio::test]
    async fn a_pattern_made_by_github_is_no_picture() {
        let server = MockServer::start().await;
        let url = answer_avatar(&server, picture(png(420))).await;
        assert_eq!(
            client(&server).avatar(&url, None).await.unwrap(),
            Avatar::Found {
                image: None,
                etag: Some("\"p1\"".into())
            }
        );
    }

    #[tokio::test]
    async fn what_cannot_be_someones_picture_is_an_error() {
        for answer in [
            ResponseTemplate::new(200).set_body_string("<html>Sign in to Wi-Fi</html>"),
            picture([png(80), vec![0; 1024 * 1024]].concat()), // larger than GitHub accepts
            ResponseTemplate::new(404),
            ResponseTemplate::new(503),
        ] {
            let server = MockServer::start().await;
            let url = answer_avatar(&server, answer).await;
            let error = client(&server).avatar(&url, None).await.unwrap_err();
            assert_ne!(error.kind, ErrorKind::Offline);
            assert_eq!(requests(&server).await, 1, "the next sync is soon enough to try again");
        }
    }

    #[tokio::test]
    async fn pictures_come_from_github_only() {
        let client = GitHubClient::new(GITHUB_API.parse().unwrap()).unwrap();
        for url in [
            "https://avatars.githubusercontent.com/u/7?v=4",
            "https://private-avatars.githubusercontent.com/u/7?jwt=abc&v=4",
        ] {
            assert!(client.avatar_address(url).is_ok(), "{url}");
        }
        for url in [
            "http://avatars.githubusercontent.com/u/7",
            "https://avatars.githubusercontent.com.example.org/u/7",
            "https://avatars.githubusercontent.com@example.org/u/7",
            "https://examplegithubusercontent.com/u/7",
            "https://192.168.0.1/u/7",
            "file:///C:/Windows/win.ini",
            "/u/7",
            "",
        ] {
            let error = client.avatar_address(url).unwrap_err();
            assert_eq!(error.kind, ErrorKind::Internal, "{url}");
        }
    }

    // Secrets ----------------------------------------------------------------

    #[tokio::test]
    async fn token_is_absent_from_debug_output_and_errors() {
        assert!(!format!("{:?}", token()).contains(TOKEN));

        let server = MockServer::start().await;
        for status in [401, 403, 404, 422, 500] {
            server.reset().await;
            answer_user(&server, ResponseTemplate::new(status)).await;
            let error = client(&server).authenticated_user(&token()).await.unwrap_err();
            assert!(!format!("{error:?}").contains(TOKEN));
        }
    }
}
