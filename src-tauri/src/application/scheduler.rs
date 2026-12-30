//! Decides when to sync, and runs every sync. One task does both, so two can never overlap.

use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use chrono::{DateTime, TimeDelta, Utc};
use serde::Serialize;
use tokio::sync::Notify;

use super::avatars;
use super::connection;
use super::context::AppContext;
use super::sync::sync_all;
use crate::domain::error::{AppError, ErrorKind, Result};
use crate::domain::news::{NewPullRequest, News};
use crate::infrastructure::github::RateLimit;
use crate::infrastructure::persistence::{account, repositories, settings};

/// The pause after a run that could not reach GitHub, and the shortest pause of all.
const SHORT_PAUSE: TimeDelta = TimeDelta::minutes(1);

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub is_running: bool,
    /// Repositories finished in the current run, of `total`.
    pub done: usize,
    pub total: usize,
    pub current_repository: Option<String>,
    pub last_success_at: Option<DateTime<Utc>>,
    pub next_sync_at: Option<DateTime<Utc>>,
    /// Why the latest run ended early. Problems with one repository are kept with that repository.
    pub error: Option<AppError>,
    pub rate_limit: Option<RateLimit>,
}

pub struct Scheduler {
    ctx: Arc<AppContext>,
    status: Mutex<SyncStatus>,
    on_change: Box<dyn Fn(SyncStatus) + Send + Sync>,
    on_news: Box<dyn Fn(News) + Send + Sync>,
    requested: Notify,
    replan: Notify,
}

struct LastRun {
    finished_at: DateTime<Utc>,
    stopped_by: Option<AppError>,
}

impl Scheduler {
    /// `on_change` hears about every step, in order. `on_news` hears about pull requests that others opened.
    pub fn new(
        ctx: Arc<AppContext>,
        on_change: impl Fn(SyncStatus) + Send + Sync + 'static,
        on_news: impl Fn(News) + Send + Sync + 'static,
    ) -> Self {
        Self {
            ctx,
            status: Mutex::default(),
            on_change: Box::new(on_change),
            on_news: Box::new(on_news),
            requested: Notify::new(),
            replan: Notify::new(),
        }
    }

    pub fn status(&self) -> SyncStatus {
        self.lock().clone()
    }

    /// Syncs now, or once more after the sync that is already running.
    pub fn request_sync(&self) {
        self.requested.notify_one();
    }

    /// Call after changing the settings or the account.
    pub fn replan(&self) {
        self.replan.notify_one();
    }

    /// Runs until the task is aborted.
    pub async fn run(&self) {
        let mut last_run = None;
        self.update(|status| status.last_success_at = self.last_success_at());
        loop {
            let next = self.plan(last_run.as_ref());
            self.update(|status| match next {
                Ok(next) => status.next_sync_at = next,
                Err(error) => status.error = Some(error),
            });
            let next = self.lock().next_sync_at;
            tokio::select! {
                biased;
                () = self.requested.notified() => {}
                () = self.replan.notified() => continue,
                () = until(next) => {}
            }
            last_run = Some(self.sync_once().await);
        }
    }

    fn plan(&self, last_run: Option<&LastRun>) -> Result<Option<DateTime<Utc>>> {
        let interval = self.ctx.db.with(|c| settings::load(c))?.sync_interval_minutes;
        let is_connected = connection::current(&self.ctx)?.is_connected;
        Ok(next_run(interval, is_connected, last_run, Utc::now()))
    }

    async fn sync_once(&self) -> LastRun {
        self.update(|status| {
            *status = SyncStatus {
                is_running: true,
                last_success_at: status.last_success_at,
                error: status.error.take(),
                rate_limit: status.rate_limit,
                ..SyncStatus::default()
            }
        });
        let report = sync_all(&self.ctx, &|progress| {
            self.update(|status| {
                status.done = progress.done;
                status.total = progress.total;
                status.current_repository = Some(progress.repository);
            });
        })
        .await;
        self.announce(&report.new);
        if report.stopped_by.is_none() {
            // Everything that matters is in by now, so a failure here is not worth a message.
            let _ = avatars::refresh(&self.ctx).await;
        }
        // Having no account yet is where everyone starts, not a failure.
        let error = report
            .stopped_by
            .clone()
            .filter(|error| error.kind != ErrorKind::NotConnected);
        self.update(|status| {
            *status = SyncStatus {
                last_success_at: self.last_success_at(),
                error,
                rate_limit: self.ctx.github.rate_limit(),
                ..SyncStatus::default()
            }
        });
        LastRun {
            finished_at: Utc::now(),
            stopped_by: report.stopped_by,
        }
    }

    fn announce(&self, new: &[NewPullRequest]) {
        let read = self.ctx.db.with(|c| Ok((settings::load(c)?, account::load(c)?)));
        // They are in the lists by now, so a failure here is not worth a message.
        if let Ok((settings, account)) = read
            && settings.announce_new
            && let Some(news) = News::about(new, account.map(|account| account.login).as_deref())
        {
            (self.on_news)(news);
        }
    }

    fn last_success_at(&self) -> Option<DateTime<Utc>> {
        self.ctx
            .db
            .with(|c| repositories::last_success_at(c))
            .unwrap_or_default()
    }

    fn update(&self, change: impl FnOnce(&mut SyncStatus)) {
        let status = {
            let mut status = self.lock();
            change(&mut status);
            status.clone()
        };
        (self.on_change)(status);
    }

    fn lock(&self) -> MutexGuard<'_, SyncStatus> {
        self.status.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// When to sync without being asked. `None` means only on request.
fn next_run(
    interval_minutes: u32,
    is_connected: bool,
    last_run: Option<&LastRun>,
    now: DateTime<Utc>,
) -> Option<DateTime<Utc>> {
    if interval_minutes == 0 || !is_connected {
        return None;
    }
    let Some(LastRun {
        finished_at,
        stopped_by,
    }) = last_run
    else {
        return Some(now);
    };
    let soon = *finished_at + SHORT_PAUSE;
    match stopped_by {
        Some(error) if error.kind == ErrorKind::Unauthorized => None,
        Some(error) if error.kind == ErrorKind::Offline => Some(soon),
        Some(AppError {
            retry_at: Some(retry_at),
            ..
        }) => Some(soon.max(*retry_at)),
        _ => Some(*finished_at + TimeDelta::minutes(interval_minutes.into())),
    }
}

/// Watches the clock instead of one long timer, which would stand still while the PC sleeps.
async fn until(time: Option<DateTime<Utc>>) {
    let Some(time) = time else {
        return std::future::pending().await;
    };
    while let Ok(left) = (time - Utc::now()).to_std()
        && !left.is_zero()
    {
        tokio::time::sleep(left.min(Duration::from_secs(30))).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;
    use crate::domain::settings::{Settings, Theme};
    use crate::infrastructure::github::GitHubUser;
    use crate::infrastructure::persistence::repositories::Bookmark;
    use crate::infrastructure::persistence::{account, avatars, pull_requests, settings};
    use crate::test_support::{World, png, pull_request_json, token};
    use chrono::TimeDelta;
    use serde_json::{Value, json};
    use std::time::Duration;
    use url::Url;
    use wiremock::matchers::{path, path_regex};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    // When ---------------------------------------------------------------------

    fn at(time: &str) -> DateTime<Utc> {
        format!("2026-12-29T{time}Z").parse().unwrap()
    }

    fn ended(stopped_by: Option<AppError>) -> LastRun {
        LastRun {
            finished_at: at("09:00:00"),
            stopped_by,
        }
    }

    #[test]
    fn syncs_at_start_and_then_follows_the_interval() {
        assert_eq!(next_run(10, true, None, at("08:00:00")), Some(at("08:00:00")));
        assert_eq!(
            next_run(10, true, Some(&ended(None)), at("09:00:01")),
            Some(at("09:10:00"))
        );
        assert_eq!(
            next_run(60, true, Some(&ended(None)), at("09:00:01")),
            Some(at("10:00:00"))
        );
    }

    #[test]
    fn does_nothing_by_itself_when_switched_off_or_disconnected() {
        for last_run in [
            None,
            Some(ended(None)),
            Some(ended(Some(AppError::new(ErrorKind::Offline, "")))),
        ] {
            assert_eq!(next_run(0, true, last_run.as_ref(), at("09:00:01")), None);
            assert_eq!(next_run(10, false, last_run.as_ref(), at("09:00:01")), None);
        }
    }

    #[test]
    fn rejected_token_pauses_periodic_sync() {
        let rejected = ended(Some(AppError::new(ErrorKind::Unauthorized, "")));
        assert_eq!(next_run(10, true, Some(&rejected), at("09:00:01")), None);
    }

    #[test]
    fn waits_for_the_rate_limit_reset() {
        let limited = |until| ended(Some(AppError::new(ErrorKind::RateLimited, "").retry_at(until)));
        assert_eq!(
            next_run(5, true, Some(&limited(at("09:45:00"))), at("09:00:01")),
            Some(at("09:45:00"))
        );
        assert_eq!(
            next_run(60, true, Some(&limited(at("09:02:00"))), at("09:00:01")),
            Some(at("09:02:00"))
        );
        // A reset that has already passed must not turn into a tight loop.
        assert_eq!(
            next_run(10, true, Some(&limited(at("08:59:00"))), at("09:00:01")),
            Some(at("09:01:00"))
        );
    }

    #[test]
    fn tries_again_soon_after_being_offline() {
        let offline = ended(Some(AppError::new(ErrorKind::Offline, "")));
        assert_eq!(next_run(60, true, Some(&offline), at("09:00:01")), Some(at("09:01:00")));
    }

    // How ----------------------------------------------------------------------

    struct Running {
        server: MockServer,
        ctx: Arc<AppContext>,
        scheduler: Arc<Scheduler>,
        history: Arc<Mutex<Vec<SyncStatus>>>,
        news: Arc<Mutex<Vec<News>>>,
        task: tokio::task::JoinHandle<()>,
    }

    impl Drop for Running {
        fn drop(&mut self) {
            self.task.abort();
        }
    }

    impl Running {
        /// Starts the scheduler. GitHub takes `latency` to answer that acme/api has no pull requests.
        async fn start(world: World, latency: Duration) -> Self {
            let World { server, ctx } = world;
            Mock::given(path("/repos/acme/api/pulls"))
                .respond_with(ResponseTemplate::new(200).set_body_json(json!([])).set_delay(latency))
                .mount(&server)
                .await;
            let ctx = Arc::new(ctx);
            let history = Arc::new(Mutex::new(Vec::new()));
            let news = Arc::new(Mutex::new(Vec::new()));
            let (log, told) = (history.clone(), news.clone());
            let scheduler = Arc::new(Scheduler::new(
                ctx.clone(),
                move |status| log.lock().unwrap().push(status),
                move |news| told.lock().unwrap().push(news),
            ));
            let running = scheduler.clone();
            let task = tokio::spawn(async move { running.run().await });
            Self {
                server,
                ctx,
                scheduler,
                history,
                news,
                task,
            }
        }

        async fn until(&self, what: &str, condition: impl Fn(&SyncStatus) -> bool) {
            for _ in 0..1000 {
                if condition(&self.scheduler.status()) {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            panic!("never happened: {what}. Status: {:?}", self.scheduler.status());
        }

        /// Waits for a finished run whose follow-up is planned (or known not to come).
        async fn until_idle(&self) {
            self.until("a finished run", |s| !s.is_running && s.last_success_at.is_some())
                .await;
            tokio::time::sleep(Duration::from_millis(30)).await;
            self.until("no further run", |s| !s.is_running).await;
        }

        /// Every run asks once for the list of open pull requests.
        async fn runs(&self) -> usize {
            let requests = self.server.received_requests().await.unwrap();
            let is_open_list = |url: &Url| {
                url.query_pairs()
                    .any(|(name, value)| name == "state" && value == "open")
            };
            requests.iter().filter(|request| is_open_list(&request.url)).count()
        }

        fn save_interval(&self, sync_interval_minutes: u32) {
            save_interval(&self.ctx, sync_interval_minutes);
            self.scheduler.replan();
        }
    }

    const SETTINGS: Settings = Settings {
        sync_interval_minutes: 10,
        stale_after_days: 7,
        theme: Theme::System,
        show_widget: true,
        announce_new: true,
    };

    fn save_interval(ctx: &AppContext, sync_interval_minutes: u32) {
        let changed = Settings {
            sync_interval_minutes,
            ..SETTINGS
        };
        ctx.db.write(|c| settings::save(c, changed)).unwrap();
    }

    fn minutes_until(time: Option<DateTime<Utc>>) -> i64 {
        (time.expect("a planned sync") - Utc::now() + TimeDelta::seconds(5)).num_minutes()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reports_every_step_of_a_run() {
        let running = Running::start(World::connected().await, Duration::ZERO).await;
        running.until_idle().await;
        running.until("a plan", |s| s.next_sync_at.is_some()).await;

        let status = running.scheduler.status();
        assert_eq!(status.error, None);
        assert_eq!(minutes_until(status.next_sync_at), 10);
        let history = running.history.lock().unwrap();
        assert!(
            history
                .iter()
                .any(|s| s.is_running && s.total == 1 && s.current_repository.as_deref() == Some("acme/api"))
        );
        assert_eq!(history.last(), Some(&status), "listeners know what status() says");
    }

    /// Starts with acme/api as it was synced before, and what GitHub has there by now. Waits for the first run.
    async fn started_with(announce_new: bool, open: Vec<Value>) -> Running {
        let world = World::connected().await;
        let settings = Settings {
            announce_new,
            ..SETTINGS
        };
        let prepare = |c: &mut rusqlite::Connection| {
            repositories::record_success(c, 1, &Bookmark::default(), Utc::now())?;
            settings::save(c, settings)
        };
        world.ctx.db.with(prepare).unwrap();
        let count = open.len();
        for (at, body) in [("/repos/acme/api/pulls", json!(open)), ("", json!([]))] {
            let request = Mock::given(path_regex(format!("{at}$")));
            let answer = ResponseTemplate::new(200)
                .set_body_json(body)
                .set_delay(Duration::from_millis(40));
            request.respond_with(answer).mount(&world.server).await;
        }
        let running = Running::start(world, Duration::ZERO).await;
        running
            .until("the pull requests", |s| {
                !s.is_running && s.next_sync_at.is_some_and(|at| at > Utc::now())
            })
            .await;
        let stored = running.ctx.db.with(|c| pull_requests::list_open(c, None)).unwrap();
        assert_eq!(stored.len(), count);
        running
    }

    fn opened_by(author: &str, number: i64) -> Value {
        let mut pr = pull_request_json(number);
        pr["user"]["login"] = json!(author);
        pr
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn tells_once_about_everything_that_others_opened() {
        let open = vec![opened_by("mona", 12), opened_by("priya", 13), opened_by("ana", 14)];
        let running = started_with(true, open).await;
        running.scheduler.request_sync();
        running.until("the next run", |s| s.is_running).await;
        running.until_idle().await;

        let news = running.news.lock().unwrap();
        let titles: Vec<&str> = news.iter().map(|news| news.title.as_str()).collect();
        assert_eq!(titles, ["2 new pull requests"], "mona knows about her own");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn tells_nothing_when_that_is_switched_off() {
        let running = started_with(false, vec![opened_by("priya", 13)]).await;
        assert_eq!(*running.news.lock().unwrap(), []);
    }

    /// acme/api with one pull request by mona, whose picture GitHub answers like this.
    async fn world_with_picture(answer: ResponseTemplate) -> World {
        let world = World::connected().await;
        let mut pr = pull_request_json(12);
        pr["user"]["avatar_url"] = json!(format!("{}/u/7", world.server.uri()));
        for (at, response) in [
            (
                "/repos/acme/api/pulls",
                ResponseTemplate::new(200).set_body_json(json!([pr])),
            ),
            (
                "/repos/acme/api/pulls/12/reviews",
                ResponseTemplate::new(200).set_body_json(json!([])),
            ),
            ("/u/7", answer),
        ] {
            Mock::given(path(at)).respond_with(response).mount(&world.server).await;
        }
        world
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_pictures_are_there_when_a_sync_ends() {
        let picture = ResponseTemplate::new(200).set_body_raw(png(80), "image/png");
        let world = world_with_picture(picture.set_delay(Duration::from_millis(80))).await;
        let running = Running::start(world, Duration::ZERO).await;
        running
            .until("the end of the first run", |s| s.last_success_at.is_some())
            .await;

        let found = running.ctx.db.with(|c| avatars::list(c)).unwrap();
        assert_eq!(found.iter().map(|a| a.login.as_str()).collect::<Vec<_>>(), ["mona"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_missing_picture_is_not_a_failed_sync() {
        let world = world_with_picture(ResponseTemplate::new(500)).await;
        let running = Running::start(world, Duration::ZERO).await;
        running.until_idle().await;
        let requests = running.server.received_requests().await.unwrap();
        assert!(requests.iter().any(|request| request.url.path() == "/u/7"));
        assert_eq!(running.scheduler.status().error, None);
        running.until("a plan", |s| s.next_sync_at.is_some()).await;
        assert_eq!(minutes_until(running.scheduler.status().next_sync_at), 10);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn requests_during_a_sync_run_once_afterwards() {
        let running = Running::start(World::connected().await, Duration::from_millis(80)).await;
        running.until("the first run", |s| s.is_running).await;
        for _ in 0..3 {
            running.scheduler.request_sync();
        }
        running.until_idle().await;
        running.until_idle().await;
        assert_eq!(running.runs().await, 2);

        // Started, finished, started, finished: never two at once.
        let mut phases: Vec<bool> = running.history.lock().unwrap().iter().map(|s| s.is_running).collect();
        phases.dedup();
        assert_eq!(phases.iter().filter(|is_running| **is_running).count(), 2, "{phases:?}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn interval_zero_only_syncs_on_request() {
        let world = World::connected().await;
        save_interval(&world.ctx, 0);
        let running = Running::start(world, Duration::ZERO).await;
        tokio::time::sleep(Duration::from_millis(60)).await;
        assert_eq!(running.runs().await, 0);

        running.scheduler.request_sync();
        running.until_idle().await;
        assert_eq!(running.runs().await, 1);
        assert_eq!(running.scheduler.status().next_sync_at, None);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_new_interval_applies_at_once() {
        let running = Running::start(World::connected().await, Duration::ZERO).await;
        running
            .until("a plan", |s| s.next_sync_at.is_some() && s.last_success_at.is_some())
            .await;
        running.save_interval(30);
        running
            .until("the new plan", |s| {
                s.next_sync_at.is_some_and(|at| minutes_until(Some(at)) == 30)
            })
            .await;
        running.save_interval(0);
        running.until("no plan", |s| s.next_sync_at.is_none()).await;
        assert_eq!(running.runs().await, 1);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn waits_quietly_for_an_account_and_syncs_once_there_is_one() {
        let world = World::disconnected().await;
        world.monitor(1, "acme", "api");
        let running = Running::start(world, Duration::ZERO).await;
        running.scheduler.request_sync();
        tokio::time::sleep(Duration::from_millis(60)).await;
        assert_eq!(running.runs().await, 0);
        assert_eq!(
            running.scheduler.status().error,
            None,
            "having no account yet is not a failure"
        );

        running.ctx.tokens.save(&token()).unwrap();
        let mona = GitHubUser {
            id: 7,
            login: "mona".into(),
            name: None,
        };
        running.ctx.db.write(|c| account::save(c, &mona, Utc::now())).unwrap();
        running.scheduler.request_sync();
        running.until_idle().await;
        assert_eq!(running.runs().await, 1);
        running.until("a plan", |s| s.next_sync_at.is_some()).await;
    }
}
