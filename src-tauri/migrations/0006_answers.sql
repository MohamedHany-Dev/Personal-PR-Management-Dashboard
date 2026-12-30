-- PRFlow schema, version 6: who has answered a request for review with comments.
--
-- GitHub takes a reviewer off its list once they submit a review, but not when they only write
-- comments. Without this, a pull request would go on waiting for someone who has answered already.

CREATE TABLE answered_requests (
    pull_request_id INTEGER NOT NULL REFERENCES pull_requests (github_id) ON DELETE CASCADE,
    login           TEXT    NOT NULL,
    answered_at     TEXT    NOT NULL,
    PRIMARY KEY (pull_request_id, login)
) STRICT, WITHOUT ROWID;

-- The next sync reads the lists of open pull requests once more, and asks about each one that waits
-- for a person. Only there can be an answer.
UPDATE sync_state SET etag = NULL;
UPDATE pull_requests SET reviews_synced_for = NULL
WHERE state = 'open'
  AND github_id IN (SELECT pull_request_id FROM requested_reviewers WHERE kind = 'user');
