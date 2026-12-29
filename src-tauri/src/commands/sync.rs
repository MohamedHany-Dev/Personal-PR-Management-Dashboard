use tauri::State;

use super::AppState;
use crate::application::scheduler::SyncStatus;
use crate::domain::error::Result;

#[tauri::command]
pub async fn get_sync_status(state: State<'_, AppState>) -> Result<SyncStatus> {
    Ok(state.services()?.scheduler.status())
}

/// Returns at once. The `sync-status` event reports how it goes.
#[tauri::command]
pub async fn sync_now(state: State<'_, AppState>) -> Result<()> {
    state.services()?.scheduler.request_sync();
    Ok(())
}
