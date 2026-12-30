-- Whether PRFlow tells about pull requests that others open: with a notification, and with a flash
-- in the taskbar.
ALTER TABLE app_settings ADD COLUMN announce_new INTEGER NOT NULL DEFAULT 1 CHECK (announce_new IN (0, 1));
