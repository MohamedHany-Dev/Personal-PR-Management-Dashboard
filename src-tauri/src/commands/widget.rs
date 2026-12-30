//! What the widget asks for, besides the lists it counts.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::window;

/// The lists behind its numbers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WidgetView {
    MyTurn,
    All,
    Review,
}

/// Back to PRFlow: to the list behind a number, or without one to the page it was on.
#[tauri::command]
pub async fn open_main_window(app: AppHandle, view: Option<WidgetView>) {
    if let Some(view) = view {
        let _ = app.emit_to(window::MAIN, "open-view", view); // first, so the window comes up with the list
    }
    window::bring_to_front(&app);
}

#[tauri::command]
pub async fn close_widget(app: AppHandle) {
    window::close_widget(&app);
}

#[tauri::command]
pub async fn drag_widget(app: AppHandle) {
    window::drag_widget(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_number_opens_one_of_three_lists_and_nothing_else() {
        for name in ["my-turn", "all", "review"] {
            let view: WidgetView = serde_json::from_value(name.into()).expect(name);
            assert_eq!(serde_json::to_value(view).unwrap(), name);
        }
        for name in ["settings", "MyTurn", "../settings", ""] {
            assert!(serde_json::from_value::<WidgetView>(name.into()).is_err(), "{name}");
        }
    }
}
