-- PRFlow schema, version 5: what became of pull requests, and a dark window.

-- The list of pull requests that are no longer open is read some weeks back once. After that, only what is new.
ALTER TABLE sync_state ADD COLUMN closed_etag TEXT;
ALTER TABLE sync_state ADD COLUMN closed_read_to TEXT;  -- every change up to this moment is here. Null before the first time

-- Dark is the standard now. Whoever chose light keeps it.
UPDATE app_settings SET theme = 'dark' WHERE theme = 'system';
