use std::path::PathBuf;
use std::{env, fs};

use tauri_build::{AppManifest, Attributes, WindowsAttributes};

/// Naming a command here makes Tauri refuse it to a window unless
/// that window's file in `capabilities` allows it.
const COMMANDS: &[&str] = &[
    "get_connection",
    "connect_github",
    "disconnect_github",
    "open_token_page",
    "list_accessible_repositories",
    "list_monitored_repositories",
    "set_repositories_monitored",
    "list_pull_requests",
    "list_avatars",
    "list_recent_activity",
    "list_history",
    "open_pull_request",
    "set_priority",
    "set_notes",
    "set_blocked",
    "set_follow_up",
    "set_pull_request_labels",
    "list_labels",
    "create_label",
    "update_label",
    "delete_label",
    "get_sync_status",
    "sync_now",
    "get_settings",
    "update_settings",
    "open_main_window",
    "close_widget",
    "drag_widget",
];

const WINDOWS_MANIFEST: &str = "windows-app.manifest";

fn main() {
    name_out_dir_without_spaces();
    if env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu") {
        leave_out_mingw_manifest();
    }
    println!("cargo:rerun-if-changed={WINDOWS_MANIFEST}");
    let manifest = fs::read_to_string(WINDOWS_MANIFEST).expect("the manifest is part of the source");
    let attributes = Attributes::new()
        .app_manifest(AppManifest::new().commands(COMMANDS))
        .windows_attributes(WindowsAttributes::new().app_manifest(manifest));
    tauri_build::try_build(attributes).expect("Tauri could not prepare the build");
}

/// MinGW's `gcc` adds a `default-manifest.o` to every program. Next to our own
/// manifest that makes two, and it is anyone's guess which one Windows reads.
/// `gcc` looks in `-B` folders first, where this puts an object without content.
fn leave_out_mingw_manifest() {
    const EMPTY_X64_OBJECT: [u8; 20] = [0x64, 0x86, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    let out_dir = PathBuf::from(env::var_os("OUT_DIR").expect("cargo sets OUT_DIR"));
    fs::write(out_dir.join("default-manifest.o"), EMPTY_X64_OBJECT).expect("OUT_DIR is writable");
    println!(
        "cargo:rustc-link-arg=-B{}/",
        out_dir.display().to_string().replace('\\', "/")
    );
}

/// The GNU tools that embed the icon, version and manifest cannot take a folder whose
/// path contains a space. Cargo builds from inside the package folder, so naming
/// the same output folder relative to it leaves out everything above.
fn name_out_dir_without_spaces() {
    let out_dir = PathBuf::from(env::var_os("OUT_DIR").expect("cargo sets OUT_DIR"));
    let package = env::current_dir().expect("build scripts have a working folder");
    if let Ok(relative) = out_dir.strip_prefix(package) {
        // SAFETY: the first thing this single-threaded program does.
        unsafe { env::set_var("OUT_DIR", relative) };
    }
}
