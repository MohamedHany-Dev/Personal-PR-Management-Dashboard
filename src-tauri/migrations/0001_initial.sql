-- PRFlow schema, version 1.
--
-- GitHub's data and the user's own annotations live in separate tables.
-- Synchronization writes only the first group.
--
-- Timestamps are UTC text such as 2026-12-29T09:30:00Z, so they sort correctly.

-- GitHub data ---------------------------------------------------------------

CREATE TABLE monitored_repositories (
    id         INTEGER PRIMARY KEY,  -- GitHub's repository id: survives renames
    owner      TEXT    NOT NULL,
    name       TEXT    NOT NULL,
    full_name  TEXT    NOT NULL GENERATED ALWAYS AS (owner || '/' || name) VIRTUAL,
    is_private INTEGER NOT NULL CHECK (is_private IN (0, 1)),
    is_enabled INTEGER NOT NULL CHECK (is_enabled IN (0, 1)),
    added_at   TEXT    NOT NULL
) STRICT;

CREATE TABLE sync_state (
    repository_id      INTEGER PRIMARY KEY REFERENCES monitored_repositories (id) ON DELETE CASCADE,
    last_attempt_at    TEXT,
    last_success_at    TEXT,
    last_error_kind    TEXT,
    last_error_message TEXT,
    etag               TEXT  -- set only when the whole list fitted on one page
) STRICT;

CREATE TABLE pull_requests (
    github_id          INTEGER PRIMARY KEY,
    repository_id      INTEGER NOT NULL REFERENCES monitored_repositories (id) ON DELETE CASCADE,
    number             INTEGER NOT NULL,
    title              TEXT    NOT NULL,
    author_login       TEXT,  -- null once the author deletes their account
    html_url           TEXT    NOT NULL,
    state              TEXT    NOT NULL CHECK (state IN ('open', 'closed', 'merged')),
    is_draft           INTEGER NOT NULL CHECK (is_draft IN (0, 1)),
    created_at         TEXT    NOT NULL,
    updated_at         TEXT    NOT NULL,
    closed_at          TEXT,
    merged_at          TEXT,
    head_branch        TEXT    NOT NULL,
    base_branch        TEXT    NOT NULL,
    last_synced_at     TEXT    NOT NULL,
    reviews_synced_for TEXT,  -- the updated_at value our stored reviews belong to
    UNIQUE (repository_id, number)
) STRICT;

CREATE INDEX pull_requests_by_state ON pull_requests (state, repository_id);

CREATE TABLE requested_reviewers (
    pull_request_id INTEGER NOT NULL REFERENCES pull_requests (github_id) ON DELETE CASCADE,
    kind            TEXT    NOT NULL CHECK (kind IN ('user', 'team')),
    login           TEXT    NOT NULL,
    PRIMARY KEY (pull_request_id, kind, login)
) STRICT, WITHOUT ROWID;

CREATE TABLE pull_request_reviews (
    github_id       INTEGER PRIMARY KEY,
    pull_request_id INTEGER NOT NULL REFERENCES pull_requests (github_id) ON DELETE CASCADE,
    reviewer_login  TEXT,
    is_bot          INTEGER NOT NULL CHECK (is_bot IN (0, 1)),
    state           TEXT    NOT NULL CHECK (state IN ('approved', 'changes_requested', 'commented', 'dismissed', 'pending')),
    submitted_at    TEXT
) STRICT;

CREATE INDEX pull_request_reviews_by_pull_request ON pull_request_reviews (pull_request_id);

-- The user's own data -------------------------------------------------------
-- RESTRICT on purpose: a pull request that carries notes cannot be deleted by accident.

CREATE TABLE pull_request_metadata (
    pull_request_id INTEGER PRIMARY KEY REFERENCES pull_requests (github_id) ON DELETE RESTRICT,
    priority        TEXT    NOT NULL DEFAULT 'none' CHECK (priority IN ('critical', 'high', 'medium', 'low', 'none')),
    is_blocked      INTEGER NOT NULL DEFAULT 0 CHECK (is_blocked IN (0, 1)),
    block_reason    TEXT    NOT NULL DEFAULT '',
    notes           TEXT    NOT NULL DEFAULT '',
    follow_up_at    TEXT,
    updated_at      TEXT    NOT NULL
) STRICT;

CREATE TABLE local_labels (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL COLLATE NOCASE UNIQUE,
    color      TEXT NOT NULL,
    created_at TEXT NOT NULL
) STRICT;

CREATE TABLE pull_request_labels (
    pull_request_id INTEGER NOT NULL REFERENCES pull_requests (github_id) ON DELETE RESTRICT,
    local_label_id  INTEGER NOT NULL REFERENCES local_labels (id) ON DELETE CASCADE,
    PRIMARY KEY (pull_request_id, local_label_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX pull_request_labels_by_label ON pull_request_labels (local_label_id);

-- One row each --------------------------------------------------------------
-- The access token is never stored here. It lives in Windows Credential Manager.

CREATE TABLE github_account (
    id                INTEGER PRIMARY KEY CHECK (id = 1),
    github_id         INTEGER NOT NULL,
    login             TEXT    NOT NULL,
    name              TEXT,
    is_token_rejected INTEGER NOT NULL DEFAULT 0 CHECK (is_token_rejected IN (0, 1)),
    connected_at      TEXT    NOT NULL
) STRICT;

CREATE TABLE app_settings (
    id                    INTEGER PRIMARY KEY CHECK (id = 1),
    sync_interval_minutes INTEGER NOT NULL DEFAULT 10,
    stale_after_days      INTEGER NOT NULL DEFAULT 7,
    theme                 TEXT    NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark'))
) STRICT;

INSERT INTO app_settings (id) VALUES (1);
