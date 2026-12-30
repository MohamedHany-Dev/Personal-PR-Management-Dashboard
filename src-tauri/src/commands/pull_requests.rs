use chrono::Utc;
use tauri::State;

use super::{AppState, open_in_browser};
use crate::domain::activity::Activity;
use crate::domain::error::Result;
use crate::domain::history::{self, PastPullRequest};
use crate::infrastructure::persistence::avatars::{self, AvatarItem};
use crate::infrastructure::persistence::pull_requests::{self, PullRequestItem};
use crate::infrastructure::persistence::{account, activity, history as stored_history};

#[tauri::command]
pub async fn list_pull_requests(state: State<'_, AppState>) -> Result<Vec<PullRequestItem>> {
    state.ctx()?.db.with(|c| {
        let me = account::load(c)?.map(|account| account.login);
        pull_requests::list_open(c, me.as_deref())
    })
}

/// The pictures of the people on them, as far as they have one.
#[tauri::command]
pub async fn list_avatars(state: State<'_, AppState>) -> Result<Vec<AvatarItem>> {
    state.ctx()?.db.with(|c| avatars::list(c))
}

#[tauri::command]
pub async fn list_recent_activity(state: State<'_, AppState>) -> Result<Vec<Activity>> {
    state.ctx()?.db.with(|c| activity::recent(c, activity::SHOWN))
}

/// What became of the pull requests of the last weeks, for the numbers and charts of the dashboard.
#[tauri::command]
pub async fn list_history(state: State<'_, AppState>) -> Result<Vec<PastPullRequest>> {
    let ctx = state.ctx()?;
    ctx.db.with(|c| stored_history::list(c, Utc::now() - history::PERIOD))
}

/// Takes an id, not an address: the window cannot make PRFlow open anything else.
#[tauri::command]
pub async fn open_pull_request(state: State<'_, AppState>, id: i64) -> Result<()> {
    let url = state.ctx()?.db.with(|c| pull_requests::url(c, id))?;
    open_in_browser(&url)
}
