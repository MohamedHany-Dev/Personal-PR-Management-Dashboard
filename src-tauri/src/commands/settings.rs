use tauri::{Manager, State, WebviewWindow};

use super::AppState;
use crate::domain::error::Result;
use crate::domain::news::News;
use crate::domain::settings::{Settings, Theme};
use crate::infrastructure::persistence::settings;
use crate::notification;

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<Settings> {
    state.ctx()?.db.with(|c| settings::load(c))
}

#[tauri::command]
pub async fn update_settings(window: WebviewWindow, state: State<'_, AppState>, settings: Settings) -> Result<()> {
    let services = state.services()?;
    let settings = settings.checked()?;
    let before = services.ctx.db.write(|c| {
        let before = settings::load(c)?;
        settings::save(c, settings)?;
        Ok(before)
    })?;
    services.scheduler.replan();
    if settings.starts_announcing(before) {
        notification::tell(window.app_handle(), &News::example());
    }
    // Only cosmetic: a window that keeps its old colours is no reason to report a failure.
    let _ = window.set_theme(window_theme(settings.theme));
    Ok(())
}

/// The window's own theme, which its title bar and the page inside both follow.
pub fn window_theme(theme: Theme) -> Option<tauri::Theme> {
    match theme {
        Theme::System => None,
        Theme::Light => Some(tauri::Theme::Light),
        Theme::Dark => Some(tauri::Theme::Dark),
    }
}
