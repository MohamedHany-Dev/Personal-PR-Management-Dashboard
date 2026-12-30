//! Shared by unit tests: answers shaped like GitHub's.

use std::sync::Mutex;

use chrono::{DateTime, SecondsFormat, TimeDelta, Utc};
use secrecy::SecretString;
use serde_json::{Value, json};
use wiremock::MockServer;

use crate::application::context::AppContext;
use crate::domain::error::Result;
use crate::domain::pull_request::{PullRequest, PullRequestState};
use crate::infrastructure::credentials::TokenStore;
use crate::infrastructure::github::{GitHubClient, GitHubUser};
use crate::infrastructure::persistence::account;
use crate::infrastructure::persistence::database::Database;
use crate::infrastructure::persistence::pull_requests::{self, PullRequestItem};
use crate::infrastructure::persistence::repositories::{self, RepositorySelection};

pub const TOKEN: &str = "github_pat_TESTONLY";

pub fn token() -> SecretString {
    SecretString::from(TOKEN)
}

pub fn repository_json(id: i64, owner: &str, name: &str) -> Value {
    json!({
        "id": id,
        "name": name,
        "full_name": format!("{owner}/{name}"),
        "private": true,
        "archived": false,
        "owner": { "id": 99, "login": owner, "type": "Organization" },
        "html_url": format!("https://github.com/{owner}/{name}"),
        "description": null
    })
}

/// An open pull request in acme/api (repository 1), opened by mona.
pub fn pull_request_json(number: i64) -> Value {
    json!({
        "id": 1000 + number,
        "number": number,
        "title": format!("Pull request {number}"),
        "html_url": format!("https://github.com/acme/api/pull/{number}"),
        "state": "open",
        "locked": false,
        "draft": false,
        "user": { "id": 7, "login": "mona", "type": "User" },
        "body": "Text PRFlow does not read",
        "created_at": "2026-12-01T09:00:00Z",
        "updated_at": "2026-12-02T09:00:00Z",
        "closed_at": null,
        "merged_at": null,
        "assignees": [],
        "labels": [],
        "requested_reviewers": [],
        "requested_teams": [],
        "head": { "ref": format!("feature-{number}"), "sha": "aaa", "repo": repository_json(1, "acme", "api") },
        "base": { "ref": "main", "sha": "bbb", "repo": repository_json(1, "acme", "api") }
    })
}

/// So many days before now, to the second, as in GitHub's answers.
pub fn days_ago(days: i64) -> DateTime<Utc> {
    let now = Utc::now().timestamp() - TimeDelta::days(days).num_seconds();
    DateTime::from_timestamp(now, 0).unwrap()
}

/// The same pull request as `pull_request_json`, but merged that many days ago, two days after it was opened.
pub fn merged_json(number: i64, days: i64) -> Value {
    let text = |days| json!(days_ago(days).to_rfc3339_opts(SecondsFormat::Secs, true));
    let mut pr = pull_request_json(number);
    pr["state"] = json!("closed");
    pr["created_at"] = text(days + 2);
    for moment in ["updated_at", "closed_at", "merged_at"] {
        pr[moment] = text(days);
    }
    pr
}

pub fn review_json(id: i64, login: &str, state: &str) -> Value {
    json!({
        "id": id,
        "user": { "id": 100 + id, "login": login, "type": "User" },
        "body": "",
        "state": state,
        "html_url": format!("https://github.com/acme/api/pull/12#pullrequestreview-{id}"),
        "submitted_at": format!("2026-12-02T{:02}:00:00Z", 9 + id % 12),
        "commit_id": "aaa",
        "author_association": "MEMBER"
    })
}

/// A server that hangs up on everyone, as if there was no connection. Returns its address.
pub async fn server_that_hangs_up() -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            drop(socket);
        }
    });
    address
}

/// The beginning of a square PNG, as far as PRFlow looks at it.
pub fn png(size: u32) -> Vec<u8> {
    let header = [size.to_be_bytes(), size.to_be_bytes(), [8, 2, 0, 0]].concat();
    [&b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"[..], &header, b"\0 and so on"].concat()
}

/// The same pull request as `pull_request_json`, already in PRFlow's own type.
pub fn pull_request(number: i64) -> PullRequest {
    PullRequest {
        id: 1000 + number,
        number,
        title: format!("Pull request {number}"),
        url: format!("https://github.com/acme/api/pull/{number}"),
        author: Some("mona".into()),
        state: PullRequestState::Open,
        is_draft: false,
        created_at: "2026-12-01T09:00:00Z".parse().unwrap(),
        updated_at: "2026-12-02T09:00:00Z".parse().unwrap(),
        closed_at: None,
        merged_at: None,
        head_branch: format!("feature-{number}"),
        base_branch: "main".into(),
        labels: vec![],
        requested_reviewers: vec![],
    }
}

pub fn selection(id: i64, owner: &str, name: &str) -> RepositorySelection {
    RepositorySelection {
        id,
        owner: owner.into(),
        name: name.into(),
        is_private: true,
    }
}

/// acme/api (repository 1) with one open pull request: number 12, id 1012.
pub fn database_with_pull_request() -> Database {
    let db = Database::in_memory();
    db.write(|c| {
        repositories::set_monitored(c, &[selection(1, "acme", "api")], true, Utc::now())?;
        pull_requests::save(c, 1, &pull_request(12), Some(&[]), Utc::now())
    })
    .unwrap();
    db
}

/// A token store that forgets everything when dropped.
#[derive(Default)]
pub struct MemoryTokenStore(Mutex<Option<SecretString>>);

impl TokenStore for MemoryTokenStore {
    fn load(&self) -> Result<Option<SecretString>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn save(&self, token: &SecretString) -> Result<()> {
        *self.0.lock().unwrap() = Some(token.clone());
        Ok(())
    }
    fn clear(&self) -> Result<()> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

/// PRFlow with an empty database, talking to a local stand-in for GitHub.
pub struct World {
    pub server: MockServer,
    pub ctx: AppContext,
}

impl World {
    pub async fn disconnected() -> Self {
        let server = MockServer::start().await;
        let ctx = AppContext {
            db: Database::in_memory(),
            github: GitHubClient::new(server.uri().parse().unwrap()).unwrap(),
            tokens: Box::new(MemoryTokenStore::default()),
        };
        Self { server, ctx }
    }

    /// Connected as mona and monitoring acme/api (repository 1).
    pub async fn connected() -> Self {
        let world = Self::disconnected().await;
        world.ctx.tokens.save(&token()).unwrap();
        let mona = GitHubUser {
            id: 7,
            login: "mona".into(),
            name: None,
        };
        world.ctx.db.with(|c| account::save(c, &mona, Utc::now())).unwrap();
        world.monitor(1, "acme", "api");
        world
    }

    pub fn monitor(&self, id: i64, owner: &str, name: &str) {
        self.set_monitored(id, owner, name, true);
    }

    pub fn set_monitored(&self, id: i64, owner: &str, name: &str, monitored: bool) {
        let chosen = [selection(id, owner, name)];
        self.ctx
            .db
            .with(|c| repositories::set_monitored(c, &chosen, monitored, Utc::now()))
            .unwrap();
    }

    pub fn count(&self, sql: &str) -> i64 {
        self.ctx
            .db
            .with(|c| Ok(c.query_row(sql, [], |row| row.get(0))?))
            .unwrap()
    }

    pub fn open_items(&self) -> Vec<PullRequestItem> {
        self.ctx.db.with(|c| pull_requests::list_open(c, Some("mona"))).unwrap()
    }
}
