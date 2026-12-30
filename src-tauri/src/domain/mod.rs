//! The rules of PRFlow. Nothing here knows about HTTP, SQLite or Tauri.

/// Defines an enum whose variants have one fixed text form, used both over IPC and in the database.
macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize)]
        pub enum $name { $(#[serde(rename = $text)] $variant),+ }

        #[allow(dead_code)] // not every one of these enums is stored
        impl $name {
            pub fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text),+ }
            }

            pub fn from_text(text: &str) -> Option<Self> {
                match text { $($text => Some(Self::$variant),)+ _ => None }
            }
        }
    };
}

pub mod activity;
pub mod avatar;
pub mod customization;
pub mod error;
pub mod history;
pub mod news;
pub mod placement;
pub mod pull_request;
pub mod repository;
pub mod settings;
