mod application;
mod commands;
mod domain;
mod infrastructure;

#[cfg(test)]
mod test_support;

use std::error::Error;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::async_runtime::{self, JoinHandle};
use tauri::webview::PageLoadEvent;
use tauri::{App, AppHandle, Emitter, Manager, RunEvent, WebviewWindowBuilder};

use application::context::AppContext;
use application::scheduler::Scheduler;
use commands::settings::window_theme;
use commands::{AppState, Services};
use domain::error::{AppError, Result};
use domain::settings::Theme;
use infrastructure::credentials::WindowsTokenStore;
use infrastructure::github::{GITHUB_API, GitHubClient};
use infrastructure::persistence::database::Database;
use infrastructure::persistence::settings;

/// Development builds keep their own token and data, next to those of an installed PRFlow.
const TOKEN_SERVICE: &str = if cfg!(debug_assertions) {
    "PRFlow (dev)"
} else {
    "PRFlow"
};

pub fn run() {
    let mut builder = tauri::Builder::default();
    if !cfg!(debug_assertions) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| bring_to_front(app)));
    }

    builder
        .invoke_handler(tauri::generate_handler![
            commands::connection::get_connection,
            commands::connection::connect_github,
            commands::connection::disconnect_github,
            commands::connection::open_token_page,
            commands::repositories::list_accessible_repositories,
            commands::repositories::list_monitored_repositories,
            commands::repositories::set_repositories_monitored,
            commands::pull_requests::list_pull_requests,
            commands::pull_requests::list_recent_activity,
            commands::pull_requests::open_pull_request,
            commands::customizations::set_priority,
            commands::customizations::set_notes,
            commands::customizations::set_blocked,
            commands::customizations::set_follow_up,
            commands::customizations::set_pull_request_labels,
            commands::labels::list_labels,
            commands::labels::create_label,
            commands::labels::update_label,
            commands::labels::delete_label,
            commands::sync::get_sync_status,
            commands::sync::sync_now,
            commands::settings::get_settings,
            commands::settings::update_settings,
        ])
        .setup(|app| {
            let services = open_services(app.handle());
            if let Ok(services) = &services {
                app.manage(SyncTask::start(services.scheduler.clone()));
            }
            app.manage(AppState(services));
            open_window(app)
        })
        .build(tauri::generate_context!())
        .expect("PRFlow could not start")
        .run(|app, event| {
            if let (RunEvent::Exit, Some(task)) = (event, app.try_state::<SyncTask>()) {
                task.stop();
            }
        });
}

struct SyncTask(Mutex<Option<JoinHandle<()>>>);

impl SyncTask {
    fn start(scheduler: Arc<Scheduler>) -> Self {
        Self(Mutex::new(Some(async_runtime::spawn(
            async move { scheduler.run().await },
        ))))
    }

    /// Returns once the task has ended. A write that has begun is finished first.
    fn stop(&self) {
        if let Some(task) = self.0.lock().ok().and_then(|mut task| task.take()) {
            task.abort();
            let _ = async_runtime::block_on(task);
        }
    }
}

fn open_services(app: &AppHandle) -> Result<Services> {
    let api = development_override("PRFLOW_GITHUB_API_URL").unwrap_or_else(|| GITHUB_API.to_owned());
    let api = api
        .parse()
        .map_err(|_| AppError::validation("The address of GitHub is not valid."))?;
    let credential = development_override("PRFLOW_CREDENTIAL").unwrap_or_else(|| TOKEN_SERVICE.to_owned());
    let ctx = Arc::new(AppContext {
        db: Database::open(&data_folder(app)?.join("prflow.db"))?,
        github: GitHubClient::new(api)?,
        tokens: Box::new(WindowsTokenStore::new(credential)),
    });
    let window = app.clone();
    let scheduler = Scheduler::new(ctx.clone(), move |status| {
        let _ = window.emit("sync-status", status); // fails only while the app is closing
    });
    Ok(Services {
        ctx,
        scheduler: Arc::new(scheduler),
    })
}

/// Local, not roaming: a roaming profile would copy a live database between PCs.
fn data_folder(app: &AppHandle) -> Result<PathBuf> {
    if let Some(folder) = development_override("PRFLOW_DATA_DIR") {
        return Ok(folder.into());
    }
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(if cfg!(debug_assertions) {
        folder.join("dev")
    } else {
        folder
    })
}

/// For the end-to-end test. A release build has no such switches.
fn development_override(name: &str) -> Option<String> {
    if cfg!(debug_assertions) {
        std::env::var(name).ok()
    } else {
        None
    }
}

/// Shown once the page has loaded, so it does not flash white first.
fn open_window(app: &App) -> Result<(), Box<dyn Error>> {
    let state = app.state::<AppState>();
    let settings = state
        .0
        .as_ref()
        .ok()
        .and_then(|services| services.ctx.db.with(|c| settings::load(c)).ok());
    let theme = settings.map_or(Theme::System, |settings| settings.theme);
    WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
        .theme(window_theme(theme))
        .data_directory(data_folder(app.handle())?.join("webview"))
        .on_page_load(|window, page| {
            if page.event() == PageLoadEvent::Finished {
                let _ = window.show();
            }
        })
        .build()?;
    Ok(())
}

fn bring_to_front(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}
