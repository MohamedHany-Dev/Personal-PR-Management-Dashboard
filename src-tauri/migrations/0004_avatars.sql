-- PRFlow schema, version 4: the pictures people have on GitHub.

CREATE TABLE avatars (
    login      TEXT NOT NULL PRIMARY KEY COLLATE NOCASE,
    url        TEXT NOT NULL,  -- where GitHub has the picture. For a company's accounts it is valid only for a while
    image      BLOB,           -- null for someone without one, and as long as GitHub was not asked
    etag       TEXT,
    checked_at TEXT            -- null as long as GitHub was not asked
) STRICT;

-- GitHub names the pictures together with the pull requests and the reviews. As in version 2, the
-- next sync therefore reads every list once more, and this time the reviews as well.
UPDATE sync_state SET etag = NULL;
UPDATE pull_requests SET reviews_synced_for = NULL;
