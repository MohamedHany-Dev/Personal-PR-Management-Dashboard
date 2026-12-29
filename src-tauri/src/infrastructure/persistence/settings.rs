use rusqlite::{Connection, params};

use super::enum_column;
use crate::domain::error::Result;
use crate::domain::settings::{Settings, Theme};

pub fn load(c: &Connection) -> Result<Settings> {
    Ok(c.query_row(
        "SELECT sync_interval_minutes, stale_after_days, theme FROM app_settings",
        [],
        |row| {
            Ok(Settings {
                sync_interval_minutes: row.get("sync_interval_minutes")?,
                stale_after_days: row.get("stale_after_days")?,
                theme: enum_column(row, "theme", Theme::from_text)?,
            })
        },
    )?)
}

pub fn save(c: &Connection, settings: Settings) -> Result<()> {
    c.execute(
        "UPDATE app_settings SET sync_interval_minutes = ?1, stale_after_days = ?2, theme = ?3",
        params![
            settings.sync_interval_minutes,
            settings.stale_after_days,
            settings.theme.as_str()
        ],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::infrastructure::persistence::database::Database;

    #[test]
    fn settings_start_with_defaults_and_round_trip() {
        let db = Database::in_memory();
        let defaults = Settings {
            sync_interval_minutes: 10,
            stale_after_days: 7,
            theme: Theme::System,
        };
        assert_eq!(db.with(|c| load(c)).unwrap(), defaults);

        let changed = Settings {
            sync_interval_minutes: 0,
            stale_after_days: 30,
            theme: Theme::Dark,
        };
        db.write(|c| save(c, changed)).unwrap();
        assert_eq!(db.with(|c| load(c)).unwrap(), changed);
    }
}
