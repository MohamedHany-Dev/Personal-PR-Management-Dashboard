# What PRFlow stores

One SQLite file, `prflow.db`, in `%LOCALAPPDATA%\com.prflow.desktop`. Development builds use the folder `dev` in it. The GitHub token is not in there: it is in Windows Credential Manager.

```mermaid
erDiagram
    monitored_repositories ||--o| sync_state : "last result"
    monitored_repositories ||--o{ pull_requests : has
    pull_requests ||--o{ github_labels : "labels on GitHub"
    pull_requests ||--o{ requested_reviewers : asks
    pull_requests ||--o{ pull_request_reviews : got
    pull_requests ||--o| pull_request_metadata : "your part"
    pull_requests ||--o{ pull_request_labels : "your labels"
    local_labels ||--o{ pull_request_labels : ""
```

| Table                                 | What is in it                                                                                                          | Written by       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `monitored_repositories`              | The repositories you chose. One you deselect stays, switched off, so your notes are there again if you select it later | You              |
| `sync_state`                          | When each repository was last synced, and what went wrong                                                              | Sync             |
| `pull_requests`                       | Pull requests, also closed and merged ones                                                                             | Sync             |
| `github_labels`                       | The labels each pull request has on GitHub                                                                             | Sync             |
| `requested_reviewers`                 | People and teams who were asked to review                                                                              | Sync             |
| `pull_request_reviews`                | The reviews                                                                                                            | Sync             |
| `pull_request_metadata`               | Priority, notes, blocked reason, follow-up                                                                             | You              |
| `local_labels`, `pull_request_labels` | Your labels, and what they are on                                                                                      | You              |
| `github_account`                      | Who is connected, and whether GitHub still accepts the token. One row                                                  | Connecting, sync |
| `app_settings`                        | Sync interval, days until stale, theme, whether the widget is shown, and where you left it. One row                    | You              |

Pull requests and repositories have GitHub's own ids as keys, so a renamed repository keeps its data. Times are UTC, as text.

A pull request that carries your notes or your own labels cannot be deleted: the database refuses it (`ON DELETE RESTRICT`).

## What is worked out, not stored

`domain/pull_request.rs` works these out each time, so they always fit the data.

**Where a reviewer stands.** The latest approval, request for changes or dismissal counts. A later comment does not take it back, but being asked again does. The author's own reviews are replies and do not count.

**Review status**, the first that fits:

| Status            | When                                       |
| ----------------- | ------------------------------------------ |
| Changes requested | Any reviewer stands at "changes requested" |
| Approved          | Any reviewer approved                      |
| Commented         | A person commented. Bots do not count      |
| Review pending    | None of these                              |

**Who it waits for.** A draft waits for nobody.

| Waits for | When                                                                   |
| --------- | ---------------------------------------------------------------------- |
| Review    | The review is pending, or someone commented and others are still asked |
| Author    | Changes were requested, or someone commented and nobody else is asked  |
| You       | You are asked to review, or it is yours and waits for its author       |

A request to a team does not count as a request to you, because GitHub does not tell a read-only token who belongs to a team.

**Stale**: no activity on GitHub for as many days as you chose.

## Changing the tables

Never edit a migration that was released. Add the next file to `src-tauri/migrations` and to `MIGRATIONS` in `persistence/database.rs`. Before an upgrade, PRFlow saves a copy of the database next to it, such as `prflow.v1.bak.db`. An upgrade that fails is undone completely.
