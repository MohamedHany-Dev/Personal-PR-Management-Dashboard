//! Copies open pull requests from GitHub into the local database.

use std::collections::{BTreeMap, HashMap};

use chrono::Utc;
use futures::stream::{self, StreamExt, TryStreamExt};
use secrecy::SecretString;

use super::context::AppContext;
use crate::domain::error::{AppError, ErrorKind, Result};
use crate::domain::pull_request::{PullRequest, Review};
use crate::domain::repository::RepoRef;
use crate::infrastructure::github::OpenPullRequests;
use crate::infrastructure::persistence::account;
use crate::infrastructure::persistence::pull_requests::{self, Known};
use crate::infrastructure::persistence::repositories::{self, SyncTarget};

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
        match sync_repository(ctx, &token, target).await {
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

/// Every pull request is stored together with its reviews. Until all of them are
/// in, none is closed and the repository does not count as synced.
async fn sync_repository(ctx: &AppContext, token: &SecretString, target: &SyncTarget) -> Result<()> {
    let listed = match ctx
        .github
        .open_pull_requests(token, &target.repo, target.etag.as_deref())
        .await?
    {
        OpenPullRequests::Listed(listed) => listed,
        OpenPullRequests::NotModified => {
            return ctx
                .db
                .with(|c| repositories::record_success(c, target.id, target.etag.as_deref(), Utc::now()));
        }
    };
    let repo = match listed.repository {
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

    // By id: a pull request opened while we were paging can be listed twice.
    let mut found: BTreeMap<i64, PullRequest> = listed.pull_requests.into_iter().map(|pr| (pr.id, pr)).collect();
    let left = known
        .values()
        .filter(|pr| pr.is_open && !found.contains_key(&pr.id))
        .collect();
    let (closed, unknown) = look_up(ctx, token, &repo, left).await?;
    found.extend(closed.into_iter().map(|pr| (pr.id, pr)));

    let found: Vec<PullRequest> = found.into_values().collect();
    for batch in found.chunks(BATCH) {
        let reviews = changed_reviews(ctx, token, &repo, batch, &known).await?;
        ctx.db.write(|c| {
            repositories::forget_etag(c, target.id)?;
            for pr in batch {
                pull_requests::save(c, target.id, pr, reviews.get(&pr.id).map(Vec::as_slice), Utc::now())?;
            }
            Ok(())
        })?;
    }
    ctx.db.write(|c| {
        for id in unknown {
            pull_requests::mark_closed(c, id, Utc::now())?;
        }
        repositories::rename(c, target.id, &repo)?;
        repositories::record_success(c, target.id, listed.etag.as_deref(), Utc::now())
    })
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

/// Reviews by pull request id, leaving out pull requests that did not change since we last asked.
async fn changed_reviews(
    ctx: &AppContext,
    token: &SecretString,
    repo: &RepoRef,
    pull_requests: &[PullRequest],
    known: &HashMap<i64, Known>,
) -> Result<HashMap<i64, Vec<Review>>> {
    let mut requests = Vec::new();
    for pr in pull_requests {
        let synced_for = known.get(&pr.id).and_then(|known| known.reviews_synced_for);
        if synced_for != Some(pr.updated_at) {
            let (id, number) = (pr.id, pr.number);
            requests.push(async move { Ok((id, ctx.github.reviews(token, repo, number).await?)) });
        }
    }
    in_parallel(requests).await
}

/// Runs a few requests at a time. The first failure cancels the rest.
async fn in_parallel<T, C: Default + Extend<T>>(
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
    use crate::test_support::{World, pull_request_json, repository_json, review_json};
    use chrono::{DateTime, Utc};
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

    /// Replaces everything GitHub answers: this list, and no reviews on any pull request.
    async fn github_has(world: &World, pull_requests: Vec<Value>) {
        world.server.reset().await;
        answer(world, LIST, ok(json!(pull_requests)).insert_header("etag", "\"v1\"")).await;
        Mock::given(path_regex(r"/reviews$"))
            .respond_with(ok(json!([])))
            .with_priority(200)
            .mount(&world.server)
            .await;
    }

    async fn answer(world: &World, at: &str, response: ResponseTemplate) {
        Mock::given(path(at)).respond_with(response).mount(&world.server).await;
    }

    async fn requested_paths(world: &World) -> Vec<String> {
        let requests = world.server.received_requests().await.unwrap();
        requests.iter().map(|r| r.url.path().to_owned()).collect()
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
                failed: 0,
                stopped_by: None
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
    async fn unchanged_repository_costs_one_request() {
        let world = World::connected().await;
        github_has(&world, vec![pull_request_json(12)]).await;
        sync(&world).await;

        world.server.reset().await;
        Mock::given(path(LIST))
            .and(header("if-none-match", "\"v1\""))
            .respond_with(ResponseTemplate::new(304))
            .mount(&world.server)
            .await;
        let report = sync(&world).await;
        assert_eq!(report.synced, 1);
        assert_eq!(requested_paths(&world).await, [LIST]);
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

        assert_eq!(
            requested_paths(&world).await,
            [LIST, "/repos/acme/api/pulls/12/reviews"]
        );
        let approved = world.open_items().into_iter().find(|i| i.number == 13).unwrap();
        assert_eq!(
            approved.review_status,
            ReviewStatus::Approved,
            "untouched reviews are kept"
        );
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
            // GitHub would answer 304 here, because page one has not changed.
            Mock::given(path(LIST))
                .and(header_exists("if-none-match"))
                .respond_with(ResponseTemplate::new(304))
                .with_priority(1)
                .mount(&world.server)
                .await;
            Mock::given(path(LIST))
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
            Mock::given(path_regex(r"/reviews$"))
                .respond_with(ok(json!([])))
                .mount(&world.server)
                .await;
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
                failed: 0,
                stopped_by: None
            }
        );
        assert!(world.open_items().is_empty());
        assert_eq!(
            world.count("SELECT count(*) FROM pull_request_metadata WHERE notes = 'ask Ana'"),
            1
        );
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
            requested_paths(&world).await.is_empty(),
            "a deselected repository is not synced"
        );

        world.set_monitored(1, "acme", "api", true);
        assert_annotated(&world.open_items()[0]);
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
                stopped_by: None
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
        answer(&world, LIST, ok(json!(after)).insert_header("etag", "\"v2\"")).await;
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
        let asked = requested_paths(&world)
            .await
            .iter()
            .filter(|path| path.ends_with("/reviews"))
            .count();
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
            requested_paths(&world).await.len(),
            1,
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
        assert_eq!(requested_paths(&world).await.len(), 1);
    }

    #[tokio::test]
    async fn without_an_account_nothing_is_requested() {
        let world = World::disconnected().await;
        world.monitor(1, "acme", "api");
        assert_eq!(sync(&world).await.stopped_by.unwrap().kind, ErrorKind::NotConnected);
        assert!(requested_paths(&world).await.is_empty());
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

        let mut stranger = pull_request_json(50);
        stranger["base"]["repo"] = repository_json(777, "acme", "api");
        github_has(&world, vec![stranger]).await;
        sync(&world).await;

        assert_eq!(numbers(&world.open_items()), [12]);
        assert_eq!(repository_error(&world, 1).unwrap().kind, ErrorKind::NotFound);
    }
}
