use chrono::Utc;
use tauri::State;

use super::AppState;
use crate::domain::customization::{Label, LabelInput};
use crate::domain::error::Result;
use crate::infrastructure::persistence::labels;

#[tauri::command]
pub async fn list_labels(state: State<'_, AppState>) -> Result<Vec<Label>> {
    state.ctx()?.db.with(|c| labels::list(c))
}

#[tauri::command]
pub async fn create_label(state: State<'_, AppState>, input: LabelInput) -> Result<Label> {
    let input = input.checked()?;
    state.ctx()?.db.write(|c| labels::create(c, &input, Utc::now()))
}

#[tauri::command]
pub async fn update_label(state: State<'_, AppState>, id: i64, input: LabelInput) -> Result<Label> {
    let input = input.checked()?;
    state.ctx()?.db.write(|c| labels::update(c, id, &input))
}

#[tauri::command]
pub async fn delete_label(state: State<'_, AppState>, id: i64) -> Result<()> {
    state.ctx()?.db.write(|c| labels::delete(c, id))
}
