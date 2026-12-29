//! What the window may ask for. A command checks its input and hands over to the layers below.
//!
//! Adding one takes four steps: write it here, list it in `lib.rs` and `build.rs`,
//! allow it in `capabilities/main.json`, and call it from `tauri-backend.ts`.

pub mod connection;
pub mod customizations;
pub mod labels;
pub mod pull_requests;
pub mod repositories;
pub mod settings;
pub mod sync;

use std::sync::Arc;

use crate::application::context::AppContext;
use crate::application::scheduler::Scheduler;
use crate::domain::error::{AppError, ErrorKind, Result};

pub struct Services {
    pub ctx: Arc<AppContext>,
    pub scheduler: Arc<Scheduler>,
}

/// Holds the reason instead when PRFlow could not open its data. The window
/// still appears then, and every command tells it what is wrong.
pub struct AppState(pub Result<Services>);

impl AppState {
    fn services(&self) -> Result<&Services> {
        self.0.as_ref().map_err(Clone::clone)
    }

    fn ctx(&self) -> Result<&AppContext> {
        Ok(&self.services()?.ctx)
    }
}

/// Shows a page in the default browser.
fn open_in_browser(url: &str) -> Result<()> {
    tauri_plugin_opener::open_url(github_page(url)?, None::<&str>)
        .map_err(|_| AppError::new(ErrorKind::Internal, "Windows could not open your browser."))
}

/// Addresses come from synced data, so nothing but GitHub's own pages gets through.
fn github_page(url: &str) -> Result<&str> {
    if url.starts_with("https://github.com/") {
        Ok(url)
    } else {
        Err(AppError::validation("PRFlow only opens pages on github.com."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn only_github_pages_are_opened() {
        assert!(github_page("https://github.com/acme/api/pull/12").is_ok());
        for url in [
            "http://github.com/acme/api/pull/12",
            "https://github.com.example.org/acme",
            "https://github.com@example.org/acme",
            "file:///C:/Windows/System32/calc.exe",
            "calc.exe",
            "",
        ] {
            assert!(github_page(url).is_err(), "{url}");
        }
    }

    /// The window calls exactly the commands its capability allows.
    #[test]
    fn capabilities_match_what_the_window_calls() {
        let called: BTreeSet<String> = include_str!("../../../src/app/core/backend/tauri-backend.ts")
            .split("invoke<")
            .skip(1)
            .map(|call| {
                call.split('\'')
                    .nth(1)
                    .expect("a command name in quotes")
                    .replace('_', "-")
            })
            .collect();
        let capability: serde_json::Value = serde_json::from_str(include_str!("../../capabilities/main.json")).unwrap();
        let allowed: BTreeSet<String> = capability["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|permission| permission.as_str().unwrap().strip_prefix("allow-").map(str::to_owned))
            .collect();
        assert_eq!(called, allowed);
        assert!(called.len() > 20, "the file was read");
    }
}
