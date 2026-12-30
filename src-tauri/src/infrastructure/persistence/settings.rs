use rusqlite::{Connection, params};

use super::enum_column;
use crate::domain::error::Result;
use crate::domain::placement::Place;
use crate::domain::settings::{Settings, Theme};

pub fn load(c: &Connection) -> Result<Settings> {
    Ok(c.query_row(
        "SELECT sync_interval_minutes, stale_after_days, theme, show_widget FROM app_settings",
        [],
        |row| {
            Ok(Settings {
                sync_interval_minutes: row.get("sync_interval_minutes")?,
                stale_after_days: row.get("stale_after_days")?,
                theme: enum_column(row, "theme", Theme::from_text)?,
                show_widget: row.get("show_widget")?,
            })
        },
    )?)
}

pub fn save(c: &Connection, settings: Settings) -> Result<()> {
    c.execute(
        "UPDATE app_settings SET sync_interval_minutes = ?1, stale_after_days = ?2, theme = ?3, show_widget = ?4",
        params![
            settings.sync_interval_minutes,
            settings.stale_after_days,
            settings.theme.as_str(),
            settings.show_widget
        ],
    )?;
    Ok(())
}

/// None until the user has moved the widget.
pub fn widget_place(c: &Connection) -> Result<Option<Place>> {
    let (x, y): (Option<i32>, Option<i32>) = c.query_row("SELECT widget_x, widget_y FROM app_settings", [], |row| {
        Ok((row.get("widget_x")?, row.get("widget_y")?))
    })?;
    Ok(x.zip(y).map(|(x, y)| Place { x, y }))
}

pub fn save_widget_place(c: &Connection, place: Place) -> Result<()> {
    c.execute(
        "UPDATE app_settings SET widget_x = ?1, widget_y = ?2",
        params![place.x, place.y],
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
            show_widget: true,
        };
        assert_eq!(db.with(|c| load(c)).unwrap(), defaults);

        let changed = Settings {
            sync_interval_minutes: 0,
            stale_after_days: 30,
            theme: Theme::Dark,
            show_widget: false,
        };
        db.write(|c| save(c, changed)).unwrap();
        assert_eq!(db.with(|c| load(c)).unwrap(), changed);
    }

    #[test]
    fn the_widget_keeps_its_place_when_the_settings_change() {
        let db = Database::in_memory();
        assert_eq!(db.with(|c| widget_place(c)).unwrap(), None);

        let place = Place { x: -700, y: 500 };
        db.write(|c| save_widget_place(c, place)).unwrap();
        let settings = db.with(|c| load(c)).unwrap();
        db.write(|c| save(c, settings)).unwrap();
        assert_eq!(db.with(|c| widget_place(c)).unwrap(), Some(place));
    }
}
