use chrono::{DateTime, Utc};
use tauri::State;

use super::AppState;
use crate::domain::customization::{Priority, checked_block_reason, checked_notes};
use crate::domain::error::Result;
use crate::infrastructure::persistence::customizations;

#[tauri::command]
pub async fn set_priority(state: State<'_, AppState>, id: i64, priority: Priority) -> Result<()> {
    state
        .ctx()?
        .db
        .write(|c| customizations::set_priority(c, id, priority, Utc::now()))
}

#[tauri::command]
pub async fn set_notes(state: State<'_, AppState>, id: i64, notes: String) -> Result<()> {
    let notes = checked_notes(&notes)?;
    state
        .ctx()?
        .db
        .write(|c| customizations::set_notes(c, id, notes, Utc::now()))
}

/// Without a reason, the pull request is no longer blocked.
#[tauri::command]
pub async fn set_blocked(state: State<'_, AppState>, id: i64, reason: Option<String>) -> Result<()> {
    let reason = reason.as_deref().map(checked_block_reason).transpose()?;
    state
        .ctx()?
        .db
        .write(|c| customizations::set_blocked(c, id, reason, Utc::now()))
}

#[tauri::command]
pub async fn set_follow_up(state: State<'_, AppState>, id: i64, at: Option<DateTime<Utc>>) -> Result<()> {
    state
        .ctx()?
        .db
        .write(|c| customizations::set_follow_up(c, id, at, Utc::now()))
}

#[tauri::command]
pub async fn set_pull_request_labels(state: State<'_, AppState>, id: i64, label_ids: Vec<i64>) -> Result<()> {
    state.ctx()?.db.write(|c| customizations::set_labels(c, id, &label_ids))
}
