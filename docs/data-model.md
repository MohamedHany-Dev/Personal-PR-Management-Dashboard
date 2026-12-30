# What PRFlow stores

One SQLite file, `prflow.db`, in `%LOCALAPPDATA%\com.prflow.desktop`. Development builds use the folder `dev` in it. The GitHub token is not in there: it is in Windows Credential Manager.

```mermaid
erDiagram
    monitored_repositories ||--o| sync_state : "last result"
    monitored_repositories ||--o{ pull_requests : has
    pull_requests ||--o{ github_labels : "labels on GitHub"
    pull_requests ||--o{ requested_reviewers : asks
    pull_requests ||--o{ answered_requests : "answered with comments"
    pull_requests ||--o{ pull_request_reviews : got
    pull_requests ||--o| pull_request_metadata : "your part"
    pull_requests ||--o{ pull_request_labels : "your labels"
    local_labels ||--o{ pull_request_labels : ""
```

| Table                                 | What is in it                                                                                                                                | Written by       |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `monitored_repositories`              | The repositories you chose. One you deselect stays, switched off, so your notes are there again if you select it later                       | You              |
| `sync_state`                          | When each repository was last synced, what went wrong, and how far its merged and closed ones were read                                      | Sync             |
| `pull_requests`                       | All open pull requests, and those that ended since 12 weeks before the first sync                                                            | Sync             |
| `github_labels`                       | The labels each pull request has on GitHub                                                                                                   | Sync             |
| `requested_reviewers`                 | People and teams who were asked to review                                                                                                    | Sync             |
| `answered_requests`                   | Who of those people has answered with comments, without submitting a review                                                                  | Sync             |
| `pull_request_reviews`                | The reviews                                                                                                                                  | Sync             |
| `avatars`                             | The pictures of people, and where GitHub has them. They stay after a pull request closes, for the recent activity                            | Sync             |
| `pull_request_metadata`               | Priority, notes, blocked reason, follow-up                                                                                                   | You              |
| `local_labels`, `pull_request_labels` | Your labels, and what they are on                                                                                                            | You              |
| `github_account`                      | Who is connected, and whether GitHub still accepts the token. One row                                                                        | Connecting, sync |
| `app_settings`                        | Sync interval, days until stale, theme, whether to tell about new pull requests, whether the widget is shown, and where you left it. One row | You              |

Pull requests and repositories have GitHub's own ids as keys, so a renamed repository keeps its data. Times are UTC, as text.

A pull request that carries your notes or your own labels cannot be deleted: the database refuses it (`ON DELETE RESTRICT`).

## What is worked out, not stored

`domain/pull_request.rs` works these out each time, so they always fit the data.

**Where a reviewer stands.** The latest approval, request for changes or dismissal counts. A later comment does not take it back, but being asked again does. The author's own reviews are replies and do not count.

**An answer without a review.** GitHub takes reviewers off its list once they submit a review. Those who only write comments stay on it, although it is not their turn any more. So for each person who is asked, PRFlow looks at the last step in the conversation:

- If it was their own comment, they have answered. That counts like a review that only comments. PRFlow cannot tell what a comment means, so every one counts.
- They are asked again once the author writes something, asks for another review or ends the draft, and once there is a new commit. A commit that only merges another branch does not count.

**Review status**, the first that fits:

| Status            | When                                       |
| ----------------- | ------------------------------------------ |
| Changes requested | Any reviewer stands at "changes requested" |
| Approved          | Any reviewer approved                      |
| Commented         | A person commented. Bots do not count      |
| Review pending    | None of these                              |

**Who it waits for.** A draft waits for nobody.

| Waits for | When                                                                                   |
| --------- | -------------------------------------------------------------------------------------- |
| Review    | The review is pending, or someone commented and others are still asked                 |
| Author    | Changes were requested, or someone commented and nobody else is asked                  |
| You       | You are asked to review and have not answered, or it is yours and waits for its author |

A request to a team does not count as a request to you, because GitHub does not tell a read-only token who belongs to a team.

**Stale**: no activity on GitHub for as many days as you chose.

## What the dashboard counts

It covers 12 weeks. A week is seven days of your own calendar, and the last one ends today.

| Number                       | How it is counted                                                                      |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| Total                        | Open, merged and closed together                                                       |
| Open                         | What is open now, whenever it was opened                                               |
| Merged, closed               | What ended in the 12 weeks. "Closed" is closed without merging                         |
| Opened per week              | By the day it was opened, whatever became of it                                        |
| Average cycle time           | From opening to merging, for what was merged in that week                              |
| Average time to first review | From opening to the first review, for what got its first review in the last seven days |

- Both averages are calendar time: nights and weekends count. So does the time as a draft, because GitHub's lists do not say when it ended.
- A review counts when it comes from another person, not from the author or a bot. What is a draft now, or has no review yet, is left out. It does not count as zero.
- A week in which nothing was merged has no column.
- As long as PRFlow has not read the past of a repository, the dashboard says which one is missing.

## Changing the tables

Never edit a migration that was released. Add the next file to `src-tauri/migrations` and to `MIGRATIONS` in `persistence/database.rs`. Before an upgrade, PRFlow saves a copy of the database next to it, such as `prflow.v1.bak.db`. An upgrade that fails is undone completely.
