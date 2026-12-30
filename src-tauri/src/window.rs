//! PRFlow's two windows: the main one, and the widget that takes its place while it is minimized
//! or behind another window.

use std::error::Error;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;

use tauri::async_runtime;
use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Manager, Monitor, PhysicalPosition, UserAttentionType, WebviewWindow, WebviewWindowBuilder, Window,
    WindowEvent, Wry,
};
use tokio::sync::Mutex;
use windows::Win32::Graphics::Dwm::{DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DwmSetWindowAttribute};
use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

use crate::commands::AppState;
use crate::commands::settings::window_theme;
use crate::data_folder;
use crate::domain::placement::{Place, Screen, place};
use crate::domain::settings::{Settings, Theme};
use crate::infrastructure::persistence::database::Database;
use crate::infrastructure::persistence::settings;

pub const MAIN: &str = "main";
const WIDGET: &str = "widget";

/// How long another window has to be in front before the widget appears. Without this, it would
/// flash up when you only pass by, as with Alt + Tab and straight back.
const GLANCE: Duration = Duration::from_millis(250);

/// How long the widget has to rest before its new place is saved.
const AT_REST: Duration = Duration::from_millis(300);

/// Held while the widget is being opened. Two at once would both find none, and one would stay for good.
static OPENING: Mutex<()> = Mutex::const_new(());
/// Whether the user has closed the widget. It stays away until PRFlow was open again.
static WAS_CLOSED: AtomicBool = AtomicBool::new(false);
/// Whether the user has moved the widget since it appeared. Where PRFlow or Windows
/// puts it is nothing to remember.
static WAS_DRAGGED: AtomicBool = AtomicBool::new(false);
/// Tells the end of a move from the steps on the way.
static STEPS: AtomicU32 = AtomicU32::new(0);

/// Shown once the page has loaded, so it does not flash white first.
pub fn open_main(app: &AppHandle) -> Result<(), Box<dyn Error>> {
    builder(app, MAIN)?
        .on_page_load(|window, page| {
            if page.event() == PageLoadEvent::Finished {
                let _ = window.show();
            }
        })
        .build()?;
    Ok(())
}

/// Makes PRFlow's button in the taskbar flash. It stays lit until PRFlow is opened. While PRFlow is
/// in front, Tauri does nothing.
pub fn flash(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.request_user_attention(Some(UserAttentionType::Informational));
    }
}

pub fn stop_flashing(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.request_user_attention(None);
    }
}

pub fn bring_to_front(app: &AppHandle) {
    stop_flashing(app); // it would go on for a few seconds otherwise
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Keeps the widget in step with the main window: it is there while that one is out of the way.
pub fn on_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    match (window.label(), event) {
        (MAIN, WindowEvent::Resized(_)) if is_minimized(app) => open_widget(app, Duration::ZERO),
        (MAIN, WindowEvent::Focused(false)) => open_widget(app, GLANCE),
        // It can change its size while it is still behind another window.
        (MAIN, WindowEvent::Resized(_)) if is_away(app) => {}
        // On its own, the widget would keep PRFlow running after the main window was closed.
        (MAIN, WindowEvent::Resized(_) | WindowEvent::Focused(true) | WindowEvent::Destroyed) => {
            WAS_CLOSED.store(false, Ordering::Relaxed);
            remove_widget(app);
        }
        (WIDGET, WindowEvent::Moved(at)) => remember_place(app, Place { x: at.x, y: at.y }),
        // It takes a moment to go. PRFlow may be out of the way again in the meantime.
        (WIDGET, WindowEvent::Destroyed) => open_widget(app, Duration::ZERO),
        _ => {}
    }
}

/// From here on the widget follows the mouse, until its button is released.
pub fn drag_widget(app: &AppHandle) {
    if let Some(widget) = app.get_webview_window(WIDGET) {
        WAS_DRAGGED.store(true, Ordering::Relaxed);
        let _ = widget.start_dragging();
    }
}

pub fn close_widget(app: &AppHandle) {
    WAS_CLOSED.store(true, Ordering::Relaxed);
    remove_widget(app);
}

fn remove_widget(app: &AppHandle) {
    if let Some(widget) = app.get_webview_window(WIDGET) {
        let _ = widget.destroy();
    }
}

/// Built anew each time, so it always starts with the latest numbers and colours.
fn open_widget(app: &AppHandle, after: Duration) {
    let app = app.clone();
    // Not right here: on Windows, building a window while an event is being handled never ends.
    async_runtime::spawn(async move {
        tokio::time::sleep(after).await;
        let _one_at_a_time = OPENING.lock().await;
        if is_widget_wanted(&app) && app.get_webview_window(WIDGET).is_none() {
            let _ = build_widget(&app); // without it, PRFlow is still in the taskbar
        }
    });
}

fn is_widget_wanted(app: &AppHandle) -> bool {
    is_away(app)
        && !WAS_CLOSED.load(Ordering::Relaxed)
        && settings(app).is_some_and(|settings| settings.show_widget)
}

/// Whether the main window is minimized or another one is in front of it. Not once it is closed.
fn is_away(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN).is_some() && (is_minimized(app) || !is_in_front(app))
}

/// Asks Windows. Tauri does not know: it calls the window focused only while the page is not.
fn is_in_front(app: &AppHandle) -> bool {
    // SAFETY: takes nothing, and what it returns is only compared.
    let front = unsafe { GetForegroundWindow() };
    app.get_webview_window(MAIN)
        .is_some_and(|main| main.hwnd().is_ok_and(|main| main == front))
}

fn is_minimized(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN)
        .is_some_and(|main| main.is_minimized().unwrap_or(false))
}

fn build_widget(app: &AppHandle) -> Result<(), Box<dyn Error>> {
    let widget = builder(app, WIDGET)?
        .on_page_load(|widget, page| {
            if page.event() != PageLoadEvent::Finished || widget.is_visible().unwrap_or(false) {
                return;
            }
            if is_widget_wanted(widget.app_handle()) {
                let _ = put_in_place(&widget);
                let _ = widget.show();
            } else {
                let _ = widget.destroy(); // PRFlow came back, or was closed, in the meantime
            }
        })
        .build()?;
    round_corners(&widget)?;
    Ok(())
}

/// Windows 11 rounds every window with a title bar. This one has to ask. Windows 10 refuses.
fn round_corners(widget: &WebviewWindow) -> tauri::Result<()> {
    let (window, round) = (widget.hwnd()?, DWMWCP_ROUND);
    let size = size_of_val(&round) as u32;
    // SAFETY: Windows reads `round` during the call, and no more than its size.
    let _ = unsafe { DwmSetWindowAttribute(window, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw const round).cast(), size) };
    Ok(())
}

fn put_in_place(widget: &WebviewWindow) -> Result<(), Box<dyn Error>> {
    WAS_DRAGGED.store(false, Ordering::Relaxed);
    let app = widget.app_handle();
    let main = app.get_webview_window(MAIN);
    let home = main.and_then(|main| main.current_monitor().ok().flatten());
    let Some(home) = home.or(app.primary_monitor()?) else {
        return Ok(());
    };
    let screens: Vec<Screen> = app.available_monitors()?.iter().map(screen).collect();
    let left_at = database(app).and_then(|db| db.with(|c| settings::widget_place(c)).ok().flatten());
    let size = widget.outer_size()?.to_logical::<f64>(widget.scale_factor()?);
    let place = place((size.width, size.height), left_at, screen(&home), &screens);
    widget.set_position(PhysicalPosition::new(place.x, place.y))?;
    Ok(())
}

fn screen(monitor: &Monitor) -> Screen {
    let free = monitor.work_area();
    Screen {
        x: free.position.x,
        y: free.position.y,
        width: free.size.width as i32,
        height: free.size.height as i32,
        scale: monitor.scale_factor(),
    }
}

/// Windows reports every step of a move. Only the place where it ends is saved.
fn remember_place(app: &AppHandle, place: Place) {
    if !WAS_DRAGGED.load(Ordering::Relaxed) {
        return;
    }
    let step = STEPS.fetch_add(1, Ordering::Relaxed) + 1;
    let app = app.clone();
    async_runtime::spawn(async move {
        tokio::time::sleep(AT_REST).await;
        if STEPS.load(Ordering::Relaxed) == step
            && let Some(db) = database(&app)
        {
            let _ = db.write(|c| settings::save_widget_place(c, place)); // then it starts in its corner again
        }
    });
}

/// A window from `tauri.conf.json`, in the colours the user has chosen.
fn builder<'a>(app: &'a AppHandle, label: &str) -> Result<WebviewWindowBuilder<'a, Wry, AppHandle>, Box<dyn Error>> {
    let windows = &app.config().app.windows;
    let config = windows.iter().find(|window| window.label == label);
    let theme = settings(app).map_or(Theme::Dark, |settings| settings.theme);
    Ok(
        WebviewWindowBuilder::from_config(app, config.expect("both windows are in tauri.conf.json"))?
            .theme(window_theme(theme))
            .data_directory(data_folder(app)?.join("webview")),
    )
}

fn settings(app: &AppHandle) -> Option<Settings> {
    database(app)?.with(|c| settings::load(c)).ok()
}

/// None when PRFlow could not open its data. The main window then says why.
fn database(app: &AppHandle) -> Option<&Database> {
    let state = app.state::<AppState>().inner();
    state.0.as_ref().ok().map(|services| &services.ctx.db)
}
