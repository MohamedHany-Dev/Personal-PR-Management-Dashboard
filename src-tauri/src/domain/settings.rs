use serde::{Deserialize, Serialize};

use super::error::{AppError, Result};

text_enum! {
    Theme { System => "system", Light => "light", Dark => "dark" }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// 0 turns periodic synchronization off.
    pub sync_interval_minutes: u32,
    /// Days without activity after which a pull request counts as stale.
    pub stale_after_days: u32,
    pub theme: Theme,
    /// The small window with the numbers, while PRFlow is minimized.
    pub show_widget: bool,
    /// A notification, and a flash in the taskbar, when others open pull requests.
    pub announce_new: bool,
}

impl Settings {
    /// Whether the user has just switched the notifications on. Then they get to see one.
    pub fn starts_announcing(self, before: Self) -> bool {
        self.announce_new && !before.announce_new
    }

    pub fn checked(self) -> Result<Self> {
        if !matches!(self.sync_interval_minutes, 0 | 5 | 10 | 15 | 30 | 60) {
            return Err(AppError::validation("Choose one of the listed sync intervals."));
        }
        if !(1..=90).contains(&self.stale_after_days) {
            return Err(AppError::validation("Choose between 1 and 90 days."));
        }
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error::ErrorKind;

    fn check(sync_interval_minutes: u32, stale_after_days: u32) -> Result<Settings> {
        Settings {
            sync_interval_minutes,
            stale_after_days,
            theme: Theme::System,
            show_widget: true,
            announce_new: true,
        }
        .checked()
    }

    #[test]
    fn an_example_is_due_only_when_the_notifications_are_switched_on() {
        let settings = |announce_new, stale_after_days| Settings {
            announce_new,
            ..check(10, stale_after_days).unwrap()
        };
        assert!(settings(true, 7).starts_announcing(settings(false, 7)));
        assert!(
            !settings(true, 8).starts_announcing(settings(true, 7)),
            "something else changed"
        );
        assert!(!settings(false, 7).starts_announcing(settings(true, 7)));
        assert!(!settings(false, 8).starts_announcing(settings(false, 7)));
    }

    #[test]
    fn settings_reject_out_of_range_values() {
        for minutes in [0, 5, 10, 15, 30, 60] {
            assert!(check(minutes, 7).is_ok(), "{minutes}");
        }
        for minutes in [1, 4, 61, u32::MAX] {
            assert_eq!(check(minutes, 7).unwrap_err().kind, ErrorKind::Validation, "{minutes}");
        }
        assert!(check(10, 1).is_ok() && check(10, 90).is_ok());
        for days in [0, 91] {
            assert_eq!(check(10, days).unwrap_err().kind, ErrorKind::Validation, "{days}");
        }
    }
}
