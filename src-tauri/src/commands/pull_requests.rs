use tauri::State;

use super::{AppState, open_in_browser};
use crate::domain::activity::Activity;
use crate::domain::error::Result;
use crate::infrastructure::persistence::pull_requests::{self, PullRequestItem};
use crate::infrastructure::persistence::{account, activity};

const RECENT_ACTIVITY: u32 = 20;

#[tauri::command]
pub async fn list_pull_requests(state: State<'_, AppState>) -> Result<Vec<PullRequestItem>> {
    state.ctx()?.db.with(|c| {
        let me = account::load(c)?.map(|account| account.login);
        pull_requests::list_open(c, me.as_deref())
    })
}

#[tauri::command]
pub async fn list_recent_activity(state: State<'_, AppState>) -> Result<Vec<Activity>> {
    state.ctx()?.db.with(|c| activity::recent(c, RECENT_ACTIVITY))
}

/// Takes an id, not an address: the window cannot make PRFlow open anything else.
#[tauri::command]
pub async fn open_pull_request(state: State<'_, AppState>, id: i64) -> Result<()> {
    let url = state.ctx()?.db.with(|c| pull_requests::url(c, id))?;
    open_in_browser(&url)
}
