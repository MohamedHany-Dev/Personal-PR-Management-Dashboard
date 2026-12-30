-- The widget that stays in sight while PRFlow is minimized: whether it is wanted, and where the
-- user left it, in pixels. No place until they have moved it.
ALTER TABLE app_settings ADD COLUMN show_widget INTEGER NOT NULL DEFAULT 1 CHECK (show_widget IN (0, 1));
ALTER TABLE app_settings ADD COLUMN widget_x INTEGER;
ALTER TABLE app_settings ADD COLUMN widget_y INTEGER;
