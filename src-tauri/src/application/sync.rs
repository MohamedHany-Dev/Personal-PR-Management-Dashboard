//! Copies pull requests from GitHub into the local database: those that are open, and what became of the others.

use std::collections::{BTreeMap, HashMap};

use chrono::{DateTime, Utc};
use futures::stream::{self, StreamExt, TryStreamExt};
use secrecy::SecretString;

use super::context::AppContext;
use crate::domain::avatar::AvatarUrls;
use crate::domain::error::{AppError, ErrorKind, Result};
use crate::domain::history;
use crate::domain::news::NewPullRequest;
use crate::domain::pull_request::{Answer, PullRequest, PullRequestState, ReviewerKind, answered_requests};
use crate::domain::repository::RepoRef;
use crate::infrastructure::github::{Listing, ReviewList};
use crate::infrastructure::persistence::account;
use crate::infrastructure::persistence::avatars;
use crate::infrastructure::persistence::pull_requests::{self, Known};
use crate::infrastructure::persistence::repositories::{self, Bookmark, SyncTarget};

/// Requests in flight at once. GitHub asks for fewer than 100.
const PARALLEL_REQUESTS: usize = 6;

/// Pull requests stored in one go, so a long first sync keeps what it has when it is interrupted.
const BATCH: usize = 60;

/// How far a run has got: `done` of `total` repositories, now working on `repository`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Progress {
    pub done: usize,
    pub total: usize,
    pub repository: String,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SyncReport {
    pub synced: usize,
    pub failed: usize,
    /// Those that were opened since the last time, also when the run ended early.
    pub new: Vec<NewPullRequest>,
    /// Set when the run ended early because no further repository could have succeeded.
    pub stopped_by: Option<AppError>,
}

/// Syncs every monitored repository, one after the other.
pub async fn sync_all(ctx: &AppContext, progress: &(dyn Fn(Progress) + Send + Sync)) -> SyncReport {
    let mut report = SyncReport::default();
    if let Err(error) = sync_each(ctx, progress, &mut report).await {
        report.stopped_by = Some(error);
    }
    report
}

/// Fails only with errors that would hit every other repository too.
async fn sync_each(
    ctx: &AppContext,
    progress: &(dyn Fn(Progress) + Send + Sync),
    report: &mut SyncReport,
) -> Result<()> {
    let targets = ctx.db.with(|c| repositories::sync_targets(c))?;
    let total = targets.len();
    for (done, target) in targets.iter().enumerate() {
        // Read again each time, so disconnecting or changing the account takes effect at once.
        let token = ctx.token()?;
        progress(Progress {
            done,
            total,
            repository: target.repo.to_string(),
        });
        match sync_repository(ctx, &token, target, &mut report.new).await {
            Ok(()) => {
                ctx.db.with(|c| account::set_token_rejected(c, false))?;
                report.synced += 1;
            }
            Err(error) if error.kind == ErrorKind::Unauthorized => {
                ctx.db.with(|c| account::set_token_rejected(c, true))?;
                return Err(error);
            }
            Err(error)
                if matches!(
                    error.kind,
                    ErrorKind::RateLimited | ErrorKind::Offline | ErrorKind::Storage
                ) =>
            {
                return Err(error);
            }
            Err(error) => {
                ctx.db
                    .with(|c| repositories::record_failure(c, target.id, &error, Utc::now()))?;
                report.failed += 1;
            }
        }
    }
    Ok(())
}

/// Every pull request is stored together with its reviews and answers. Until all of them
/// are in, none is closed and the repository does not count as synced. Adds to `new` what was
/// opened since the last time.
async fn sync_repository(
    ctx: &AppContext,
    token: &SecretString,
    target: &SyncTarget,
    new: &mut Vec<NewPullRequest>,
) -> Result<()> {
    let now = Utc::now();
    let oldest = now - history::PERIOD;
    let (news, bookmark) = read_lists(ctx, token, target, oldest).await?;
    let Some(news) = news else {
        return ctx
            .db
            .with(|c| repositories::record_success(c, target.id, &bookmark, now));
    };
    let repo = match news.repository {
        Some((id, _)) if id != target.id => {
            return Err(AppError::not_found(
                "This name now belongs to a different repository. Remove it in Settings and select the right one.",
            ));
        }
        Some((_, current_name)) => current_name,
        None => target.repo.clone(),
    };
    let known: HashMap<i64, Known> = ctx
        .db
        .with(|c| pull_requests::known(c, target.id))?
        .into_iter()
        .map(|pr| (pr.id, pr))
        .collect();

    // By id: one opened while we were paging is listed twice, and one that was closed
    // or opened again between the two answers is in both lists. The later change counts.
    let mut found: BTreeMap<i64, PullRequest> = BTreeMap::new();
    for pr in news.pull_requests {
        let is_wanted =
            pr.state == PullRequestState::Open || known.contains_key(&pr.id) || pr.closed_at >= Some(oldest);
        let is_later = found.get(&pr.id).is_none_or(|other| other.updated_at < pr.updated_at);
        if is_wanted && is_later {
            found.insert(pr.id, pr);
        }
    }
    let left = known
        .values()
        .filter(|pr| news.has_open_changed && pr.is_open && !found.contains_key(&pr.id))
        .collect();
    let (closed, unknown) = look_up(ctx, token, &repo, left).await?;
    found.extend(closed.into_iter().map(|pr| (pr.id, pr)));

    // GitHub counts up. One that PRFlow does not know in spite of a lower number was only opened again.
    let latest = known.values().map(|pr| pr.number).max();
    let is_new = |pr: &&PullRequest| pr.state == PullRequestState::Open && Some(pr.number) > latest;

    let found: Vec<PullRequest> = found.into_values().collect();
    for batch in found.chunks(BATCH) {
        let details = changed_details(ctx, token, &repo, batch, &known, now).await?;
        ctx.db.write(|c| {
            repositories::forget_etags(c, target.id)?;
            for pr in batch {
                let details = details.get(&pr.id);
                let reviews = details.map(|details| &details.reviews.reviews[..]);
                pull_requests::save(c, target.id, pr, reviews, Utc::now())?;
                if let Some(details) = details {
                    pull_requests::save_answers(c, pr.id, &details.answers)?;
                    avatars::note(c, &details.reviews.avatar_urls)?;
                }
            }
            Ok(())
        })?;
        if target.was_synced {
            new.extend(batch.iter().filter(is_new).map(|pr| NewPullRequest {
                repository: repo.to_string(),
                pull_request: pr.clone(),
            }));
        }
    }
    ctx.db.write(|c| {
        for id in unknown {
            pull_requests::mark_closed(c, id, Utc::now())?;
        }
        avatars::note(c, &news.avatar_urls)?;
        repositories::rename(c, target.id, &repo)?;
        repositories::record_success(c, target.id, &bookmark, Utc::now())
    })
}

/// What the lists of a repository say, as far as they have changed.
#[derive(Default)]
struct News {
    pull_requests: Vec<PullRequest>,
    avatar_urls: AvatarUrls,
    /// The id and current name of the repository that answered.
    repository: Option<(i64, RepoRef)>,
    /// Whether the list of open pull requests is part of it. Otherwise none has left that list.
    has_open_changed: bool,
}

/// Asks for both lists at once: what is open, and what ended since `oldest` or since the last
/// time. Without news, neither has changed. The bookmark is the one for the next time.
async fn read_lists(
    ctx: &AppContext,
    token: &SecretString,
    target: &SyncTarget,
    oldest: DateTime<Utc>,
) -> Result<(Option<News>, Bookmark)> {
    let (repo, mut bookmark) = (&target.repo, target.bookmark.clone());
    let read_from = bookmark.closed_read_to.map_or(oldest, |read_to| read_to.max(oldest));
    let (open, closed) = futures::join!(
        ctx.github.open_pull_requests(token, repo, bookmark.etag.as_deref()),
        ctx.github
            .closed_pull_requests(token, repo, read_from, bookmark.closed_etag.as_deref()),
    );
    let mut lists = Vec::new();
    let has_open_changed = match open? {
        Listing::Listed(open) => {
            bookmark.etag.clone_from(&open.etag);
            lists.push(open);
            true
        }
        Listing::NotModified => false,
    };
    match closed {
        Ok(Listing::Listed(closed)) => {
            let latest = closed.pull_requests.iter().map(|pr| pr.updated_at).max();
            bookmark.closed_read_to = Some(latest.unwrap_or(read_from));
            bookmark.closed_etag.clone_from(&closed.etag);
            lists.push(closed);
        }
        Ok(Listing::NotModified) => {}
        // The past can wait for the next sync. What is open now cannot.
        Err(error) if error.kind == ErrorKind::GithubUnavailable => {}
        Err(error) => return Err(error),
    }
    if lists.is_empty() {
        return Ok((None, bookmark));
    }
    let mut news = News {
        has_open_changed,
        ..News::default()
    };
    for list in lists {
        news.pull_requests.extend(list.pull_requests);
        news.avatar_urls.extend(list.avatar_urls);
        news.repository = news.repository.or(list.repository);
    }
    Ok((Some(news), bookmark))
}

/// Asks what became of pull requests that are no longer open. The second list
/// holds the ids of those GitHub does not know any more.
async fn look_up(
    ctx: &AppContext,
    token: &SecretString,
    repo: &RepoRef,
    left: Vec<&Known>,
) -> Result<(Vec<PullRequest>, Vec<i64>)> {
    let mut requests = Vec::new();
    for pr in left {
        let (id, number) = (pr.id, pr.number);
        requests.push(async move {
            match ctx.github.pull_request(token, repo, number).await {
                Ok(answer) if answer.id == id => Ok((id, Some(answer))),
                Ok(_) => Ok((id, None)),
                Err(error) if error.kind == ErrorKind::NotFound => Ok((id, None)),
                Err(error) => Err(error),
            }
        });
    }
    let answers: Vec<_> = in_parallel(requests).await?;

    let mut unknown = Vec::new();
    let mut closed = Vec::new();
    for (id, answer) in answers {
        match answer {
            Some(pr) => closed.push(pr),
            None => unknown.push(id),
        }
    }
    Ok((closed, unknown))
}

/// What GitHub tells about a pull request besides the lists.
struct Details {
    reviews: ReviewList,
    answers: Vec<Answer>,
}

/// Details by pull request id, leaving out pull requests that did not change since we last asked,
/// and those that ended too long ago for anyone to care.
async fn changed_details(
    ctx: &AppContext,
    token: &SecretString,
    repo: &RepoRef,
    pull_requests: &[PullRequest],
    known: &HashMap<i64, Known>,
    now: DateTime<Utc>,
) -> Result<HashMap<i64, Details>> {
    let mut requests = Vec::new();
    for pr in pull_requests {
        let known = known.get(&pr.id);
        let was_open = known.is_some_and(|known| known.is_open);
        let ended_long_ago = pr.closed_at.is_some_and(|at| at < now - history::REVIEWED_PERIOD);
        let has_changed = known.and_then(|known| known.reviews_synced_for) != Some(pr.updated_at);
        if has_changed && (was_open || !ended_long_ago) {
            requests.push(async move {
                let reviews = ctx.github.reviews(token, repo, pr.number).await?;
                let answers = answers(ctx, token, repo, pr).await?;
                Ok((pr.id, Details { reviews, answers }))
            });
        }
    }
    in_parallel(requests).await
}

/// Who has answered a request for review with comments. There is nothing to ask for unless the
/// pull request is open and waits for a person.
async fn answers(ctx: &AppContext, token: &SecretString, repo: &RepoRef, pr: &PullRequest) -> Result<Vec<Answer>> {
    let asks_a_person = pr
        .requested_reviewers
        .iter()
        .any(|asked| asked.kind == ReviewerKind::User);
    if pr.state != PullRequestState::Open || !asks_a_person {
        return Ok(vec![]);
    }
    match ctx.github.events(token, repo, pr.number).await {
        Ok(events) => Ok(answered_requests(pr, &events)),
        // Then GitHub's list of requested reviewers has to do. The rest is worth having without it.
        Err(error) if matches!(error.kind, ErrorKind::Forbidden | ErrorKind::NotFound) => Ok(vec![]),
        Err(error) => Err(error),
    }
}

/// Runs a few requests at a time. The first failure cancels the rest.
pub(super) async fn in_parallel<T, C: Default + Extend<T>>(
    requests: impl IntoIterator<Item = impl Future<Output = Result<T>>>,
) -> Result<C> {
    stream::iter(requests)
        .buffer_unordered(PARALLEL_REQUESTS)
        .try_collect()
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::customization::Priority;
    use crate::domain::error::ErrorKind;
    use crate::domain::pull_request::ReviewStatus;
    use crate::infrastructure::persistence::pull_requests::PullRequestItem;
    use crate::infrastructure::persistence::repositories;
    use crate::test_support::{World, days_ago, merged_json, pull_request_json, repository_json, review_json};
    use serde_json::{Value, json};
    use std::sync::Mutex;
    use wiremock::matchers::{header, header_exists, path, path_regex, query_param, query_param_is_missing};
    use wiremock::{Mock, ResponseTemplate};

    const LIST: &str = "/repos/acme/api/pulls";

    async fn sync(world: &World) -> SyncReport {
        sync_all(&world.ctx, &|_| {}).await
    }

    fn ok(body: Value) -> ResponseTemplate {
        ResponseTemplate::new(200).set_body_json(body)
    }

    fn changed_at(number: i64, updated_at: &str) -> Value {
        let mut pr = pull_request_json(number);
        pr["updated_at"] = json!(updated_at);
        pr
    }

    /// Replaces everything GitHub answers: this list of open pull requests, none
    /// that are closed, and neither reviews nor comments on any of them.
    async fn github_has(world: &World, open: Vec<Value>) {
        world.server.reset().await;
        answer_list(world, "open", ok(json!(open)).insert_header("etag", "\"v1\"")).await;
        answer_the_rest_with_nothing(world).await;
    }

    async fn answer_the_rest_with_nothing(world: &World) {
        Mock::given(path_regex(r"/pulls$|/reviews$|/timeline$"))
            .respond_with(ok(json!([])))
            .with_priority(200)
            .mount(&world.server)
            .await;
    }

    /// Those that are no longer open, the latest change first. Each page leads to the next.
    async fn github_has_closed(world: &World, etag: &str, pages: Vec<Vec<Value>>) {
        let last = pages.len();
        for (page, body) in (1..).zip(pages) {
            let mut response = ok(json!(body)).insert_header("etag", etag);
            if page < last {
                let next = format!(
                    "<{}{LIST}?state=closed&page={}>; rel=\"next\"",
                    world.server.uri(),
                    page + 1
                );
                response = response.insert_header("link", next);
            }
            let list = Mock::given(path(LIST)).and(query_param("state", "closed"));
            let list = match page {
                1 => list.and(query_param_is_missing("page")),
                _ => list.and(query_param("page", page.to_string())),
            };
            list.respond_with(response).mount(&world.server).await;
        }
    }

    /// From now on, GitHub sends no list again whose ETag it is given.
    async fn nothing_changes_any_more(world: &World) {
        Mock::given(header_exists("if-none-match"))
            .respond_with(ResponseTemplate::new(304))
            .with_priority(1)
            .mount(&world.server)
            .await;
    }

    async fn answer(world: &World, at: &str, response: ResponseTemplate) {
        Mock::given(path(at)).respond_with(response).mount(&world.server).await;
    }

    async fn answer_list(world: &World, state: &str, response: ResponseTemplate) {
        Mock::given(path(LIST))
            .and(query_param("state", state))
            .respond_with(response)
            .mount(&world.server)
            .await;
    }

    /// What GitHub was asked for since `github_has`: "open" and "closed" for the lists, such as
    /// "12/reviews" for the rest. Sorted, because both lists are asked for at once.
    async fn requested(world: &World) -> Vec<String> {
        let requests = world.server.received_requests().await.unwrap();
        let mut asked: Vec<String> = requests
            .iter()
            .map(|request| {
                let query: HashMap<_, _> = request.url.query_pairs().collect();
                let path = request.url.path();
                let path = path.rsplit_once("/pulls").or_else(|| path.rsplit_once("/issues"));
                match (query.get("state"), query.get("page")) {
                    (Some(state), None) => state.to_string(),
                    (Some(state), Some(page)) => format!("{state} {page}"),
                    _ => path.unwrap().1.trim_start_matches('/').to_owned(),
                }
            })
            .collect();
        asked.sort();
        asked
    }

    /// Number and state of every stored pull request that is not open.
    fn ended(world: &World) -> Vec<(i64, String)> {
        let read = |row: &rusqlite::Row<'_>| Ok((row.get(0)?, row.get(1)?));
        let sql = "SELECT number, state FROM pull_requests WHERE state <> 'open' ORDER BY number";
        let ended =
            |c: &mut rusqlite::Connection| Ok(c.prepare(sql)?.query_map([], read)?.collect::<rusqlite::Result<_>>()?);
        world.ctx.db.with(ended).unwrap()
    }

    fn numbers(items: &[PullRequestItem]) -> Vec<i64> {
        let mut numbers: Vec<i64> = items.iter().map(|i| i.number).collect();
        numbers.sort();
        numbers
    }

    fn repository_error(world: &World, id: i64) -> Option<AppError> {
        let all = world.ctx.db.with(|c| repositories::list_monitored(c)).unwrap();
        all.into_iter().find(|r| r.id == id).unwrap().error
    }

    /// Gives a stored pull request one of everything a person can add to it.
    fn annotate(world: &World, id: i64) {
        world
            .ctx
            .db
            .with(|c| {
                c.execute_batch(&format!(
                    "INSERT INTO pull_request_metadata (pull_request_id, priority, is_blocked, block_reason, notes, follow_up_at, updated_at)
                         VALUES ({id}, 'high', 1, 'waiting for infra', 'ask Ana', '2026-12-31T08:00:00Z', 'x');
                     INSERT INTO local_labels (id, name, color, created_at) VALUES (1, 'Backend', 'blue', 'x');
                     INSERT INTO pull_request_labels VALUES ({id}, 1);"
                ))?;
                Ok(())
            })
            .unwrap();
    }

    fn assert_annotated(item: &PullRequestItem) {
        assert_eq!(item.local.priority, Priority::High);
        assert!(item.local.is_blocked);
        assert_eq!(item.local.block_reason, "waiting for infra");
        assert_eq!(item.local.notes, "ask Ana");
        assert_eq!(item.local.follow_up_at, Some("2026-12-31T08:00:00Z".parse().unwrap()));
        assert_eq!(item.local.label_ids, [1]);
    }

    // The normal case ----------------------------------------------------------

    #[tokio::test]
    async fn first_sync_stores_prs_reviewers_and_reviews() {
        let world = World::connected().await;
        let mut pr = pull_request_json(12);
        pr["requested_reviewers"] = json!([{ "id": 9, "login": "ben", "type": "User" }]);
        github_has(&world, vec![pr, pull_request_json(13)]).await;
        answer(
            &world,
            "/repos/acme/api/pulls/12/reviews",
            ok(json!([review_json(1, "ana", "APPROVED")])),
        )
        .await;

        let report = sync(&world).await;
        assert_eq!(
            report,
            SyncReport {
                synced: 1,
                ..SyncReport::default()
            }
        );

        let items = world.open_items();
        assert_eq!(numbers(&items), [12, 13]);
        let item = items.iter().find(|i| i.number == 12).unwrap();
        assert_eq!(item.repository, "acme/api");
        assert_eq!(item.title, "Pull request 12");
        assert_eq!(item.review_status, ReviewStatus::Approved);
        assert!(item.is_mine);
        let reviewers: Vec<&str> = item.reviewers.iter().map(|r| r.login.as_str()).collect();
        assert_eq!(reviewers, ["ana", "ben"]);
    }

    #[tokio::test]
    async fn one_run_collects_every_monitored_repository() {
        let world = World::connected().await;
        world.monitor(2, "acme", "web");
        let mut in_web = pull_request_json(40);
        in_web["base"]["repo"] = repository_json(2, "acme", "web");
        github_has(&world, vec![pull_request_json(12)]).await;
        answer(&world, "/repos/acme/web/pulls", ok(json!([in_web]))).await;

        let seen = Mutex::new(Vec::new());
        let report = sync_all(&world.ctx, &|p| {
            seen.lock().unwrap().push((p.done, p.total, p.repository))
        })
        .await;

        assert_eq!(report.synced, 2);
        let mut found: Vec<(String, i64)> = world
            .open_items()
            .into_iter()
            .map(|i| (i.repository, i.number))
            .collect();
        found.sort();
        assert_eq!(found, [("acme/api".to_owned(), 12), ("acme/web".to_owned(), 40)]);
        assert_eq!(
            *seen.lock().unwrap(),
            [(0, 2, "acme/api".to_owned()), (1, 2, "acme/web".to_owned())]
        );
    }

    #[tokio::test]
    async fn syncing_twice_updates_instead_of_duplicating() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;

        let mut renamed = changed_at(12, "2026-12-03T09:00:00Z");
        renamed["title"] = json!("Better title");
        renamed["requested_reviewers"] = json!([{ "id": 9, "login": "ben", "type": "User" }]);
        github_has(&world, vec![renamed]).await;
        sync(&world).await;

        let items = world.open_items();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Better title");
        assert_eq!(items[0].reviewers[0].login, "ben");
    }

    #[tokio::test]
    async fn unchanged_repository_costs_one_request_for_each_list() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        github_has_closed(&world, "\"c1\"", vec![vec![merged_json(11, 20)]]).await;
        sync(&world).await;

        world.server.reset().await;
        for (state, etag) in [("open", "\"v1\""), ("closed", "\"c1\"")] {
            Mock::given(query_param("state", state))
                .and(header("if-none-match", etag))
                .respond_with(ResponseTemplate::new(304))
                .mount(&world.server)
                .await;
        }
        let report = sync(&world).await;
        assert_eq!(report.synced, 1);
        assert_eq!(requested(&world).await, ["closed", "open"]);
        assert_eq!(numbers(&world.open_items()), [12]);
    }

    #[tokio::test]
    async fn only_changed_prs_refetch_reviews() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12), pull_request_json(13)]).await;
        answer(
            &world,
            "/repos/acme/api/pulls/13/reviews",
            ok(json!([review_json(1, "ana", "APPROVED")])),
        )
        .await;
        sync(&world).await;

        github_has(
            &world,
            vec![changed_at(12, "2026-12-03T09:00:00Z"), pull_request_json(13)],
        )
        .await;
        sync(&world).await;

        assert_eq!(requested(&world).await, ["12/reviews", "closed", "open"]);
        let approved = world.open_items().into_iter().find(|i| i.number == 13).unwrap();
        assert_eq!(
            approved.review_status,
            ReviewStatus::Approved,
            "untouched reviews are kept"
        );
    }

    // Requests that were answered with comments -----------------------------------

    const TIMELINE: &str = "/repos/acme/api/issues/12/timeline";

    fn account(login: &str) -> Value {
        json!({ "id": 1, "login": login, "type": "User" })
    }

    fn on(day: u32) -> String {
        format!("2026-12-{day:02}T09:00:00Z")
    }

    /// Opened by ana, who asks mona for a review. Mona is the one who is connected.
    fn asks_mona(day: u32) -> Value {
        let mut pr = changed_at(12, &on(day));
        pr["user"] = account("ana");
        pr["requested_reviewers"] = json!([account("mona")]);
        pr
    }

    fn request_to(login: &str, day: u32) -> Value {
        json!({ "event": "review_requested", "requested_reviewer": account(login), "created_at": on(day) })
    }

    fn comment_by(login: &str, day: u32) -> Value {
        json!({ "event": "commented", "user": account(login), "body": "Why?", "created_at": on(day) })
    }

    /// Whether the pull request waits for mona, and whether for its author.
    fn waits_for(world: &World) -> (bool, bool) {
        let items = world.open_items();
        let asked = items.iter().find(|item| item.number == 12).unwrap();
        (asked.attention.waiting_for_me, asked.attention.waiting_for_author)
    }

    #[tokio::test]
    async fn waits_for_me_until_i_comment_and_again_once_the_author_answers() {
        let world = World::connected().await;
        let steps = [
            (2, request_to("mona", 2), (true, false)),
            (3, comment_by("mona", 3), (false, true)),
            (4, comment_by("ana", 4), (true, false)),
        ];
        let mut timeline = Vec::new();
        for (day, step, expected) in steps {
            timeline.push(step);
            github_has(&world, vec![asks_mona(day)]).await; // where mona stays on the list, comment or not
            answer(&world, TIMELINE, ok(json!(timeline))).await;
            assert_eq!(sync(&world).await.synced, 1);
            assert_eq!(waits_for(&world), expected, "day {day}");
        }
    }

    #[tokio::test]
    async fn the_timeline_is_read_only_where_a_person_is_asked_and_something_changed() {
        let world = World::connected().await;
        let mut asks_a_team = pull_request_json(13);
        asks_a_team["requested_teams"] = json!([{ "id": 3, "name": "Platform", "slug": "platform" }]);
        let mut merged = merged_json(11, 1);
        merged["requested_reviewers"] = json!([account("ben")]);
        github_has(&world, vec![asks_mona(3), asks_a_team.clone(), pull_request_json(14)]).await;
        github_has_closed(&world, "\"c1\"", vec![vec![merged]]).await;
        let timeline = json!([request_to("mona", 2), comment_by("mona", 3)]);
        answer(&world, TIMELINE, ok(timeline)).await;
        sync(&world).await;
        let everything = [
            "11/reviews",
            "12/reviews",
            "12/timeline",
            "13/reviews",
            "14/reviews",
            "closed",
            "open",
        ];
        assert_eq!(requested(&world).await, everything);

        let other = changed_at(14, "2026-12-05T09:00:00Z");
        github_has(&world, vec![asks_mona(3), asks_a_team, other]).await;
        sync(&world).await;
        assert_eq!(requested(&world).await, ["14/reviews", "closed", "open"]);
        assert_eq!(waits_for(&world), (false, true), "the answer is kept");
    }

    #[tokio::test]
    async fn an_answer_is_forgotten_once_nobody_is_asked_any_more() {
        let world = World::connected().await;
        github_has(&world, vec![asks_mona(3)]).await;
        let timeline = json!([request_to("mona", 2), comment_by("mona", 3)]);
        answer(&world, TIMELINE, ok(timeline)).await;
        sync(&world).await;
        assert_eq!(world.count("SELECT count(*) FROM answered_requests"), 1);

        let mut withdrawn = asks_mona(4);
        withdrawn["requested_reviewers"] = json!([]);
        github_has(&world, vec![withdrawn]).await;
        sync(&world).await;
        assert_eq!(world.count("SELECT count(*) FROM answered_requests"), 0);
        assert_eq!(world.open_items()[0].review_status, ReviewStatus::Pending);
    }

    #[tokio::test]
    async fn without_access_to_the_timeline_githubs_list_counts() {
        for status in [403, 404] {
            let world = World::connected().await;
            github_has(&world, vec![asks_mona(3)]).await;
            answer(&world, TIMELINE, ResponseTemplate::new(status)).await;
            assert_eq!(sync(&world).await.synced, 1, "{status}");
            assert_eq!(waits_for(&world), (true, false), "{status}");
        }
    }

    #[tokio::test]
    async fn trouble_with_the_timeline_is_made_up_for_by_the_next_sync() {
        let world = World::connected().await;
        github_has(&world, vec![asks_mona(3)]).await;
        answer(&world, TIMELINE, ResponseTemplate::new(503)).await;
        assert_eq!(sync(&world).await.failed, 1);

        github_has(&world, vec![asks_mona(3)]).await;
        let timeline = json!([request_to("mona", 2), comment_by("mona", 3)]);
        answer(&world, TIMELINE, ok(timeline)).await;
        assert_eq!(sync(&world).await.synced, 1);
        assert_eq!(waits_for(&world), (false, true));
    }

    // Pull requests that leave the open list -------------------------------------

    #[tokio::test]
    async fn merged_pr_leaves_the_open_list_with_its_merge_time() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12), pull_request_json(13)]).await;
        sync(&world).await;

        github_has(&world, vec![pull_request_json(13)]).await;
        let mut merged = changed_at(12, "2026-12-04T10:00:00Z");
        merged["state"] = json!("closed");
        merged["closed_at"] = json!("2026-12-04T10:00:00Z");
        merged["merged_at"] = json!("2026-12-04T10:00:00Z");
        answer(&world, "/repos/acme/api/pulls/12", ok(merged)).await;
        answer(
            &world,
            "/repos/acme/api/pulls/12/reviews",
            ok(json!([review_json(1, "ana", "APPROVED")])),
        )
        .await;
        sync(&world).await;

        assert_eq!(numbers(&world.open_items()), [13]);
        let kept = "SELECT count(*) FROM pull_requests WHERE number = 12 AND state = 'merged' AND merged_at = '2026-12-04T10:00:00Z'";
        assert_eq!(world.count(kept), 1);
        assert_eq!(
            world.count("SELECT count(*) FROM pull_request_reviews WHERE state = 'approved'"),
            1,
            "the final reviews are kept"
        );
    }

    #[tokio::test]
    async fn merge_on_page_two_is_noticed() {
        let world = World::connected().await;
        let next = format!("<{}{LIST}?page=2>; rel=\"next\"", world.server.uri());
        let two_pages = async |page_two: Vec<Value>| {
            world.server.reset().await;
            nothing_changes_any_more(&world).await; // because page one has not changed
            Mock::given(path(LIST))
                .and(query_param("state", "open"))
                .and(query_param_is_missing("page"))
                .respond_with(
                    ok(json!([pull_request_json(12)]))
                        .insert_header("etag", "\"v1\"")
                        .insert_header("link", next.as_str()),
                )
                .mount(&world.server)
                .await;
            Mock::given(path(LIST))
                .and(query_param("page", "2"))
                .respond_with(ok(json!(page_two)))
                .mount(&world.server)
                .await;
            answer_the_rest_with_nothing(&world).await;
            let mut merged = pull_request_json(11);
            merged["state"] = json!("closed");
            merged["merged_at"] = json!("2026-12-04T10:00:00Z");
            answer(&world, "/repos/acme/api/pulls/11", ok(merged)).await;
        };
        two_pages(vec![pull_request_json(11)]).await;
        sync(&world).await;
        assert_eq!(numbers(&world.open_items()), [11, 12]);

        two_pages(vec![]).await;
        sync(&world).await;
        assert_eq!(numbers(&world.open_items()), [12]);
    }

    #[tokio::test]
    async fn a_pull_request_github_no_longer_knows_is_closed() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;
        annotate(&world, 1012);

        github_has(&world, vec![]).await; // and /pulls/12 answers 404
        let report = sync(&world).await;
        assert_eq!(
            report,
            SyncReport {
                synced: 1,
                ..SyncReport::default()
            }
        );
        assert!(world.open_items().is_empty());
        assert_eq!(
            world.count("SELECT count(*) FROM pull_request_metadata WHERE notes = 'ask Ana'"),
            1
        );
    }

    #[tokio::test]
    async fn a_merge_that_the_other_list_tells_about_is_not_looked_up() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;

        github_has(&world, vec![]).await;
        github_has_closed(&world, "\"c1\"", vec![vec![merged_json(12, 1)]]).await;
        answer(
            &world,
            "/repos/acme/api/pulls/12/reviews",
            ok(json!([review_json(1, "ana", "APPROVED")])),
        )
        .await;
        sync(&world).await;

        assert!(world.open_items().is_empty());
        assert_eq!(ended(&world), [(12, "merged".to_owned())]);
        assert_eq!(world.count("SELECT count(*) FROM pull_request_reviews"), 1);
        assert_eq!(requested(&world).await, ["12/reviews", "closed", "open"]);
    }

    // Pull requests of the last weeks ---------------------------------------------

    #[tokio::test]
    async fn what_ended_lately_is_stored_even_if_it_was_never_seen_open() {
        let world = World::connected().await;
        let mut declined = merged_json(9, 30);
        declined["merged_at"] = json!(null);
        github_has(&world, vec![pull_request_json(12)]).await;
        github_has_closed(&world, "\"c1\"", vec![vec![merged_json(11, 1), declined]]).await;
        answer(
            &world,
            "/repos/acme/api/pulls/11/reviews",
            ok(json!([review_json(1, "ana", "APPROVED")])),
        )
        .await;
        assert_eq!(sync(&world).await.synced, 1);

        assert_eq!(numbers(&world.open_items()), [12]);
        assert_eq!(ended(&world), [(9, "closed".to_owned()), (11, "merged".to_owned())]);
        assert_eq!(world.count("SELECT count(*) FROM pull_request_reviews"), 1);
        // The reviews of number 9 are too old to matter.
        assert_eq!(requested(&world).await, ["11/reviews", "12/reviews", "closed", "open"]);
    }

    #[tokio::test]
    async fn what_ended_long_ago_is_left_out_unless_it_is_known() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;

        // Someone commented on all three only yesterday.
        let revived = |number, title: &str| {
            let mut pr = merged_json(number, 300);
            pr["updated_at"] = json!(days_ago(1));
            pr["title"] = json!(title);
            pr
        };
        github_has(&world, vec![]).await;
        let list = vec![vec![revived(12, "Known"), revived(3, "Never seen")]];
        github_has_closed(&world, "\"c1\"", list).await;
        sync(&world).await;
        assert_eq!(ended(&world), [(12, "merged".to_owned())]);
        assert_eq!(
            world.count("SELECT count(*) FROM pull_requests WHERE title = 'Known'"),
            1
        );
    }

    #[tokio::test]
    async fn the_past_is_read_once_and_then_only_what_is_new() {
        let world = World::connected().await;
        let (old, older) = (merged_json(11, 20), merged_json(10, 50));
        github_has(&world, vec![]).await;
        github_has_closed(&world, "\"c1\"", vec![vec![old.clone()], vec![older.clone()]]).await;
        sync(&world).await;
        assert_eq!(requested(&world).await, ["closed", "closed 2", "open"]);

        // Nothing is asked for twice, not even when the open pull requests change.
        github_has(&world, vec![pull_request_json(12)]).await;
        Mock::given(header("if-none-match", "\"c1\""))
            .respond_with(ResponseTemplate::new(304))
            .with_priority(1)
            .mount(&world.server)
            .await;
        sync(&world).await;
        assert_eq!(requested(&world).await, ["12/reviews", "closed", "open"]);

        // One more was merged. The first page reaches back to what is known, so the second is not read.
        github_has(&world, vec![pull_request_json(12)]).await;
        let pages = vec![vec![merged_json(13, 1), old, older], vec![merged_json(9, 60)]];
        github_has_closed(&world, "\"c2\"", pages).await;
        sync(&world).await;
        assert_eq!(requested(&world).await, ["13/reviews", "closed", "open"]);

        let merged = |number| (number, "merged".to_owned());
        assert_eq!(ended(&world), [merged(10), merged(11), merged(13)]);
        assert_eq!(numbers(&world.open_items()), [12]);
    }

    #[tokio::test]
    async fn a_merge_between_two_syncs_is_noticed_although_the_open_ones_are_the_same() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;

        nothing_changes_any_more(&world).await; // the empty list came without an ETag
        github_has_closed(&world, "\"c1\"", vec![vec![merged_json(13, 0)]]).await;
        sync(&world).await;
        assert_eq!(ended(&world), [(13, "merged".to_owned())]);
        assert_eq!(numbers(&world.open_items()), [12]);
    }

    #[tokio::test]
    async fn the_later_change_counts_when_both_lists_name_a_pull_request() {
        let world = World::connected().await;
        let open = |number, days| {
            let mut pr = pull_request_json(number);
            pr["updated_at"] = json!(days_ago(days));
            pr
        };
        // Number 12 was merged, and number 13 opened again, between the two answers.
        github_has(&world, vec![open(12, 2), open(13, 1)]).await;
        let closed = vec![vec![merged_json(12, 1), merged_json(13, 2)]];
        github_has_closed(&world, "\"c1\"", closed).await;
        sync(&world).await;
        assert_eq!(ended(&world), [(12, "merged".to_owned())]);
        assert_eq!(numbers(&world.open_items()), [13]);
    }

    #[tokio::test]
    async fn trouble_with_the_past_does_not_hold_back_what_is_open() {
        let world = World::connected().await;
        let has_history = || {
            let monitored = world.ctx.db.with(|c| repositories::list_monitored(c)).unwrap();
            monitored[0].has_history
        };
        github_has(&world, vec![pull_request_json(12)]).await;
        answer_list(&world, "closed", ResponseTemplate::new(502)).await;
        let report = sync(&world).await;
        assert_eq!((report.synced, report.failed), (1, 0));
        assert_eq!(numbers(&world.open_items()), [12]);
        assert!(!has_history(), "the numbers on the dashboard have to say so");

        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;
        assert!(has_history(), "read, although there was nothing");
    }

    #[tokio::test]
    async fn labels_are_those_on_github_even_when_only_a_label_changed() {
        let world = World::connected().await;
        let labelled = |labels: Value| {
            let mut pr = pull_request_json(12);
            pr["labels"] = labels;
            pr
        };
        let shown = || -> Vec<(String, String)> {
            let items = world.open_items();
            items[0]
                .labels
                .iter()
                .map(|l| (l.name.clone(), l.color.clone()))
                .collect()
        };
        let pair = |name: &str, color: &str| (name.to_owned(), color.to_owned());

        let first = json!([{ "name": "ui", "color": "0e8a16" }, { "name": "Bug", "color": "d73a4a" }]);
        github_has(&world, vec![labelled(first)]).await;
        sync(&world).await;
        assert_eq!(shown(), [pair("Bug", "d73a4a"), pair("ui", "0e8a16")], "by name");
        annotate(&world, 1012);

        // Renaming a label in its repository does not count as activity on the pull request.
        github_has(&world, vec![labelled(json!([{ "name": "Defect", "color": "b60205" }]))]).await;
        sync(&world).await;
        assert_eq!(shown(), [pair("Defect", "b60205")]);
        assert_annotated(&world.open_items()[0]);

        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;
        assert_eq!(shown(), []);
    }

    #[tokio::test]
    async fn notes_where_the_pictures_of_authors_and_reviewers_are() {
        let world = World::connected().await;
        let person =
            |login: &str| json!({ "id": 1, "login": login, "type": "User", "avatar_url": format!("at/{login}") });
        let mut pr = pull_request_json(12);
        pr["user"] = person("mona");
        pr["requested_reviewers"] = json!([person("ben")]);
        let mut review = review_json(1, "ana", "APPROVED");
        review["user"] = person("ana");
        let mut merged = merged_json(11, 1);
        merged["user"] = person("zoe");
        github_has(&world, vec![pr]).await;
        github_has_closed(&world, "\"c1\"", vec![vec![merged]]).await;
        answer(&world, "/repos/acme/api/pulls/12/reviews", ok(json!([review]))).await;
        sync(&world).await;

        let due = world.ctx.db.with(|c| avatars::due(c, Utc::now())).unwrap();
        let noted: Vec<(&str, &str)> = due.iter().map(|due| (due.login.as_str(), due.url.as_str())).collect();
        let everyone = [
            ("ana", "at/ana"),
            ("ben", "at/ben"),
            ("mona", "at/mona"),
            ("zoe", "at/zoe"),
        ];
        assert_eq!(noted, everyone);
    }

    // Local data -------------------------------------------------------------

    #[tokio::test]
    async fn sync_never_touches_local_customizations() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;
        annotate(&world, 1012);

        github_has(&world, vec![changed_at(12, "2026-12-03T09:00:00Z")]).await;
        answer(
            &world,
            "/repos/acme/api/pulls/12/reviews",
            ok(json!([review_json(1, "ana", "APPROVED")])),
        )
        .await;
        sync(&world).await;

        let items = world.open_items();
        assert_eq!(items[0].review_status, ReviewStatus::Approved, "the sync did happen");
        assert_annotated(&items[0]);
    }

    #[tokio::test]
    async fn deselected_repository_is_hidden_and_returns_with_its_notes() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;
        annotate(&world, 1012);

        world.set_monitored(1, "acme", "api", false);
        assert!(world.open_items().is_empty());
        world.server.reset().await;
        sync(&world).await;
        assert!(
            requested(&world).await.is_empty(),
            "a deselected repository is not synced"
        );

        world.set_monitored(1, "acme", "api", true);
        assert_annotated(&world.open_items()[0]);
    }

    // What is new --------------------------------------------------------------

    /// The numbers of those that the next sync reports as new.
    async fn new_ones(world: &World) -> Vec<i64> {
        let new = sync(world).await.new;
        new.iter().map(|new| new.pull_request.number).collect()
    }

    #[tokio::test]
    async fn reports_what_was_opened_since_the_last_time() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        assert_eq!(
            new_ones(&world).await,
            [0; 0],
            "it was there before the repository was selected"
        );

        let later = vec![pull_request_json(12), pull_request_json(13)];
        github_has(&world, later).await;
        let new = sync(&world).await.new;
        assert_eq!(new.len(), 1);
        assert_eq!(new[0].repository, "acme/api");
        assert_eq!(new[0].pull_request.title, "Pull request 13");
        assert_eq!(new_ones(&world).await, [0; 0], "only once");
    }

    #[tokio::test]
    async fn the_first_one_ever_in_a_repository_is_new() {
        let world = World::connected().await;
        github_has(&world, vec![]).await;
        sync(&world).await;
        github_has(&world, vec![pull_request_json(1)]).await;
        assert_eq!(new_ones(&world).await, [1]);
    }

    #[tokio::test]
    async fn one_that_was_opened_again_or_is_over_already_is_not_new() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;

        // 11 was closed long before PRFlow looked for the first time.
        github_has(&world, vec![pull_request_json(11), pull_request_json(12)]).await;
        github_has_closed(&world, "\"c1\"", vec![vec![merged_json(13, 1)]]).await;
        assert_eq!(new_ones(&world).await, [0; 0]);
        assert_eq!(numbers(&world.open_items()), [11, 12]);
    }

    #[tokio::test]
    async fn new_ones_are_reported_once_even_when_the_sync_is_interrupted() {
        let world = World::connected().await;
        github_has(&world, vec![]).await;
        sync(&world).await;

        let last = BATCH as i64 + 1;
        let everything: Vec<Value> = (1..=last).map(pull_request_json).collect();
        github_has(&world, everything.clone()).await;
        Mock::given(path(format!("/repos/acme/api/pulls/{last}/reviews")))
            .respond_with(ResponseTemplate::new(503))
            .mount(&world.server)
            .await;
        assert_eq!(
            new_ones(&world).await,
            (1..last).collect::<Vec<_>>(),
            "those that are stored"
        );

        github_has(&world, everything).await;
        assert_eq!(new_ones(&world).await, [last], "the rest");
    }

    // Failures -----------------------------------------------------------------

    #[tokio::test]
    async fn one_failing_repository_keeps_its_data_and_does_not_stop_the_others() {
        let world = World::connected().await;
        world.monitor(2, "acme", "web");
        github_has(&world, vec![pull_request_json(12)]).await;
        answer(&world, "/repos/acme/web/pulls", ok(json!([]))).await;
        sync(&world).await;

        world.server.reset().await;
        answer(&world, LIST, ResponseTemplate::new(500)).await;
        answer(&world, "/repos/acme/web/pulls", ok(json!([]))).await;
        let report = sync(&world).await;

        assert_eq!(
            report,
            SyncReport {
                synced: 1,
                failed: 1,
                ..SyncReport::default()
            }
        );
        assert_eq!(numbers(&world.open_items()), [12]);
        assert_eq!(repository_error(&world, 1).unwrap().kind, ErrorKind::GithubUnavailable);
        assert_eq!(repository_error(&world, 2), None);

        github_has(&world, vec![pull_request_json(12)]).await;
        answer(&world, "/repos/acme/web/pulls", ok(json!([]))).await;
        sync(&world).await;
        assert_eq!(repository_error(&world, 1), None, "a success clears the error");
    }

    #[tokio::test]
    async fn a_deleted_repository_is_reported_and_keeps_its_data() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;

        world.server.reset().await; // 404 for everything
        sync(&world).await;
        assert_eq!(repository_error(&world, 1).unwrap().kind, ErrorKind::NotFound);
        assert_eq!(numbers(&world.open_items()), [12]);
    }

    #[tokio::test]
    async fn interrupted_sync_changes_nothing_and_the_next_one_catches_up() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12), pull_request_json(13)]).await;
        answer(
            &world,
            "/repos/acme/api/pulls/12/reviews",
            ok(json!([review_json(1, "ana", "APPROVED")])),
        )
        .await;
        sync(&world).await;

        // PR 13 is gone from the list and PR 12 changed, but GitHub fails halfway through.
        let after = vec![changed_at(12, "2026-12-03T09:00:00Z")];
        world.server.reset().await;
        answer_list(&world, "open", ok(json!(after)).insert_header("etag", "\"v2\"")).await;
        answer_the_rest_with_nothing(&world).await;
        answer(&world, "/repos/acme/api/pulls/13", ResponseTemplate::new(503)).await;
        answer(&world, "/repos/acme/api/pulls/12/reviews", ResponseTemplate::new(503)).await;
        assert_eq!(sync(&world).await.failed, 1);

        let items = world.open_items();
        assert_eq!(
            numbers(&items),
            [12, 13],
            "nothing was closed on incomplete information"
        );
        let twelve = items.iter().find(|i| i.number == 12).unwrap();
        assert_eq!(twelve.review_status, ReviewStatus::Approved, "no review was lost");
        let previous: DateTime<Utc> = "2026-12-02T09:00:00Z".parse().unwrap();
        assert_eq!(twelve.updated_at, previous);

        github_has(&world, after).await;
        Mock::given(path(LIST))
            .and(header("if-none-match", "\"v2\""))
            .respond_with(ResponseTemplate::new(304))
            .with_priority(1)
            .mount(&world.server)
            .await;
        let mut closed = pull_request_json(13);
        closed["state"] = json!("closed");
        answer(&world, "/repos/acme/api/pulls/13", ok(closed)).await;
        let changes = json!([
            review_json(1, "ana", "APPROVED"),
            review_json(2, "ana", "CHANGES_REQUESTED")
        ]);
        answer(&world, "/repos/acme/api/pulls/12/reviews", ok(changes)).await;
        assert_eq!(sync(&world).await.synced, 1);

        let items = world.open_items();
        assert_eq!(numbers(&items), [12]);
        assert_eq!(items[0].review_status, ReviewStatus::ChangesRequested);
    }

    #[tokio::test]
    async fn an_interrupted_first_sync_continues_where_it_stopped() {
        let world = World::connected().await;
        let last = BATCH as i64 + 10;
        let everything: Vec<Value> = (1..=last).map(pull_request_json).collect();
        github_has(&world, everything.clone()).await;
        Mock::given(path(format!("/repos/acme/api/pulls/{last}/reviews")))
            .respond_with(ResponseTemplate::new(503))
            .mount(&world.server)
            .await;
        assert_eq!(sync(&world).await.failed, 1);
        assert_eq!(world.open_items().len(), BATCH, "the finished batch is kept");

        github_has(&world, everything).await;
        assert_eq!(sync(&world).await.synced, 1);
        assert_eq!(world.open_items().len(), last as usize);
        let asked = requested(&world).await;
        let asked = asked.iter().filter(|path| path.ends_with("/reviews")).count();
        assert_eq!(asked, 10, "reviews that are already here are not fetched again");
    }

    #[tokio::test]
    async fn rejected_token_stops_the_run_and_flags_the_account_until_it_works_again() {
        let world = World::connected().await;
        world.monitor(2, "acme", "web");
        world.server.reset().await;
        Mock::given(path_regex("^/repos/"))
            .respond_with(ResponseTemplate::new(401))
            .mount(&world.server)
            .await;

        let report = sync(&world).await;
        assert_eq!(report.stopped_by.unwrap().kind, ErrorKind::Unauthorized);
        assert_eq!(
            requested(&world).await,
            ["closed", "open"],
            "the second repository is not tried"
        );
        assert_eq!(world.count("SELECT is_token_rejected FROM github_account"), 1);
        assert_eq!(repository_error(&world, 1), None, "the repository is not to blame");

        github_has(&world, vec![]).await;
        answer(&world, "/repos/acme/web/pulls", ok(json!([]))).await;
        sync(&world).await;
        assert_eq!(world.count("SELECT is_token_rejected FROM github_account"), 0);
    }

    #[tokio::test]
    async fn rate_limit_stops_the_run_with_a_resume_time() {
        let world = World::connected().await;
        world.monitor(2, "acme", "web");
        let reset = DateTime::from_timestamp(Utc::now().timestamp() + 900, 0).unwrap();
        let limited = ResponseTemplate::new(403)
            .insert_header("x-ratelimit-limit", "5000")
            .insert_header("x-ratelimit-remaining", "0")
            .insert_header("x-ratelimit-reset", reset.timestamp().to_string());
        Mock::given(path_regex("^/repos/"))
            .respond_with(limited)
            .mount(&world.server)
            .await;

        let error = sync(&world).await.stopped_by.unwrap();
        assert_eq!(error.kind, ErrorKind::RateLimited);
        assert_eq!(error.retry_at, Some(reset));
        assert_eq!(requested(&world).await, ["closed", "open"]);
    }

    #[tokio::test]
    async fn without_an_account_nothing_is_requested() {
        let world = World::disconnected().await;
        world.monitor(1, "acme", "api");
        assert_eq!(sync(&world).await.stopped_by.unwrap().kind, ErrorKind::NotConnected);
        assert!(requested(&world).await.is_empty());
    }

    // Repositories that move -----------------------------------------------------

    #[tokio::test]
    async fn renamed_repository_keeps_its_prs_and_updates_its_name() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;
        annotate(&world, 1012);

        let mut moved = changed_at(12, "2026-12-03T09:00:00Z");
        moved["base"]["repo"] = repository_json(1, "acme-labs", "platform-api");
        github_has(&world, vec![moved]).await; // GitHub redirects the old name
        sync(&world).await;

        let items = world.open_items();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].repository, "acme-labs/platform-api");
        assert_annotated(&items[0]);
    }

    #[tokio::test]
    async fn another_repository_under_the_old_name_is_not_mixed_in() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;

        let of_a_stranger = |mut pr: Value| {
            pr["base"]["repo"] = repository_json(777, "acme", "api");
            pr
        };
        github_has(&world, vec![of_a_stranger(pull_request_json(50))]).await;
        sync(&world).await;
        assert_eq!(numbers(&world.open_items()), [12]);
        assert_eq!(repository_error(&world, 1).unwrap().kind, ErrorKind::NotFound);

        github_has(&world, vec![]).await;
        github_has_closed(&world, "\"c1\"", vec![vec![of_a_stranger(merged_json(51, 1))]]).await;
        sync(&world).await;
        assert_eq!(
            numbers(&world.open_items()),
            [12],
            "nor when only the past is left to tell"
        );
        assert_eq!(repository_error(&world, 1).unwrap().kind, ErrorKind::NotFound);
        assert_eq!(ended(&world), []);
    }
}
