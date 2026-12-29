use chrono::Utc;
use tauri::State;

use super::AppState;
use crate::domain::error::Result;
use crate::domain::repository::{AccessibleRepositories, MonitoredRepository};
use crate::infrastructure::persistence::repositories::{self, RepositorySelection};

#[tauri::command]
pub async fn list_accessible_repositories(state: State<'_, AppState>) -> Result<AccessibleRepositories> {
    let ctx = state.ctx()?;
    ctx.github.accessible_repositories(&ctx.token()?).await
}

#[tauri::command]
pub async fn list_monitored_repositories(state: State<'_, AppState>) -> Result<Vec<MonitoredRepository>> {
    state.ctx()?.db.with(|c| repositories::list_monitored(c))
}

#[tauri::command]
pub async fn set_repositories_monitored(
    state: State<'_, AppState>,
    repositories: Vec<RepositorySelection>,
    monitored: bool,
) -> Result<()> {
    state
        .ctx()?
        .db
        .write(|c| repositories::set_monitored(c, &repositories, monitored, Utc::now()))
}
