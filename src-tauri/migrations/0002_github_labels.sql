-- PRFlow schema, version 2: the labels that pull requests carry on GitHub.
--
-- Synchronization writes them. The user's own labels stay in local_labels and
-- pull_request_labels, untouched.

CREATE TABLE github_labels (
    pull_request_id INTEGER NOT NULL REFERENCES pull_requests (github_id) ON DELETE CASCADE,
    name            TEXT    NOT NULL,
    color           TEXT    NOT NULL,  -- six hexadecimal digits
    PRIMARY KEY (pull_request_id, name)
) STRICT, WITHOUT ROWID;

-- GitHub answers "not modified" for a list we already have. Without the etags, the next
-- sync reads every list once more, and so gets the labels of the pull requests in it.
UPDATE sync_state SET etag = NULL;
