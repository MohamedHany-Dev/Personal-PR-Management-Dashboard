# PRFlow MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Windows desktop app that connects to GitHub with a personal access token, syncs open pull requests from chosen repositories into SQLite, and lets one developer search, filter, prioritise, label and annotate them.

**Architecture:** One Tauri 2 process. Rust owns GitHub access, the token, SQLite and the sync loop, and hands Angular finished view models over typed commands. Angular owns presentation, filtering and sorting. A single background task runs every sync, so two syncs cannot overlap.

**Tech Stack:** Angular 22 (standalone, signals, Vitest), Tauri 2, Rust 1.101 (`x86_64-pc-windows-gnu`), rusqlite (bundled SQLite), reqwest (Windows TLS), keyring (Windows Credential Manager), wiremock.

**Spec:** [`PRFlow-Requirements.md`](../../../PRFlow-Requirements.md)

## Scope

Phases 1 to 5 of the spec, plus the installer from phase 8. This covers the MVP list (section 13) and adds the blocked status, follow-up dates and periodic sync that phases 4 and 5 and section 10 require. Section 13 defers analytics, notifications, OAuth and auto-update, so they are not here and the UI shows no placeholder for them.

## Added by the user during the build

> "when collect all pr for someone need them on one page, i don't need to enter each repo alone and check the prs inside it"

- Every list is one page across all monitored repositories, with the repository named on each row. There is no per-repository screen.
- The sidebar lists people with their open PR counts. Choosing one shows everything they opened, from every repository (`/people/:login`). An author's name anywhere in the app leads to the same page.
- Repositories can be selected all at once, or per owner, so collecting from many takes one click.

## Decisions the spec left open

| Question | Decision | Why |
|---|---|---|
| Rust toolchain | GNU, not Microsoft's | This PC refuses administrator prompts, which Microsoft's C++ tools need |
| Installer | NSIS, per-user | Installs without administrator rights; MSI would need them |
| Token store | Windows Credential Manager | OS-protected, no extra password as Stronghold needs |
| TLS | Windows' own (`native-tls`) | Honours company proxies and certificates |
| Database folder | *Local* app data, not Roaming | Roaming profiles would copy a live SQLite file between PCs |
| Stale | No activity for 7 days, configurable 1 to 90 | Spec names no threshold |
| Sync interval | 10 minutes, configurable: off, 5, 10, 15, 30, 60 | Spec default is 5 to 10 |
| GitHub API version | `2026-03-10` | Latest; checked live against the fields used |

**Review status**, per PR, from each reviewer's latest approve / request-changes / dismiss review. The author's own reviews never count. A reviewer who is asked again goes back to "requested".

- `changes_requested`: any current request for changes. Otherwise `approved`: any current approval. Otherwise `commented`: a person left a review with no verdict. Otherwise `pending`.
- *Waiting for review*: open, not draft, and `pending`, or `commented` with someone still requested.
- *Waiting for author*: open, not draft, and `changes_requested`, or `commented` with nobody still requested.
- *Waiting for me*: open, not draft, and either I am a requested reviewer, or it is my PR and it is waiting for its author.

## Decided while building

Where the plan met reality. The last column says what it costs if the decision was wrong.

| Decision | Why | If it is wrong |
|---|---|---|
| The connect form asks whose repositories you want to see. One owner takes a fine-grained token, several take a classic one with the `repo` scope | GitHub limits a fine-grained token to one owner, and "everything of one person on one page" may span several | Someone uses a token that can do more than PRFlow needs. The form warns about that |
| PRFlow shows the labels from GitHub as well (0.2.0), apart from the user's own. In the filter, labels from different repositories count as one when their names match, whatever the case | Asked for after 0.1.1. Someone who ticks "bug" means every repository's | Two labels that share a name but mean different things cannot be told apart |
| Upgrading to 0.2.0 forgets the ETags of all lists | GitHub would answer "not modified", and labels of unchanged pull requests would never arrive | Every list is read in full once more |
| Pull requests are listed by creation date, not by last change | One that changes while PRFlow reads page after page cannot slip between two pages | Nothing visible: the order is not used |
| A sync saves 60 pull requests at a time, not a whole repository | GitHub's limit per minute would make a very large repository start over forever | A sync that was cut short shows some pull requests newer than others until the next one |
| A pull request GitHub no longer knows is closed here without a date | The date is unknown, and "just now" would be made up | It is missing from the recent activity |
| Without a connection, PRFlow tries again after a minute, whatever the interval | Waiting an hour for the next try would look broken | One failed attempt per minute while offline |
| "Only when I ask" also means no sync at the start | That is what it says | One more click after opening |
| If the database cannot be opened, the window still appears and says why | A window that never opens explains nothing | None |
| Only installed versions refuse to open twice | A development build can then run next to an installed PRFlow | Two development windows are possible |
| Long lists are drawn 100 rows at a time while scrolling | Opening the details took 0.8 seconds with 1000 rows | None seen: search, filters and keys work on the whole list |
| Label suggestions appear only for someone who has no labels yet | Later they would be in the way | A name has to be typed |
| Deleting the app's data in the uninstaller also deletes the token | It would otherwise stay behind in Credential Manager | The token has to be entered again |
| PRFlow brings its own Windows manifest, and `build.rs` hides the one MinGW adds | With two it is unclear which one Windows reads | The look of standard dialogs |
| Styles are allowed by Tauri's nonce, not by `'unsafe-inline'` | Tauri switches `'unsafe-inline'` off, so the window had no styles at all | The end-to-end test fails at once |

Known limit: text typed in the last 0.4 seconds before the window closes is not saved.

## Global Constraints

- "PRFlow must run as a normal Windows desktop application": no terminal, dev server or hosted backend at runtime.
- "Never expose the token to Angular components or browser storage." The token crosses IPC once, inbound, on connect. No command returns it.
- "Never log access tokens." `SecretString` everywhere; the `Authorization` header is marked sensitive.
- "Do not overwrite local customizations during GitHub synchronization." Sync code never writes `pull_request_metadata`, `local_labels` or `pull_request_labels`.
- "Use UTC timestamps internally. Display timestamps in the user's local timezone." Stored as `YYYY-MM-DDTHH:MM:SSZ`.
- "Enable foreign keys", "Use transactions for multi-table changes", "Use SQLite migrations".
- "Validate all Tauri IPC inputs." Capabilities list each allowed command by name.
- "Avoid excessive charts and decorative UI." Light and dark themes, keyboard navigation, WCAG AA contrast.
- Rust crate `prflow`, library `prflow_lib` with crate type `rlib` only (GNU `ld` cannot export Tauri's symbol count from a `cdylib`).
- Identifier `com.prflow.desktop`, product name `PRFlow`, version `0.1.0`.
- JSON over IPC: camelCase fields, snake_case enum values.

## Review Focus

1. **A review bot comments minutes after a PR opens.** The PR must still read as waiting for review. (Task 3)
2. **A repository is renamed or moved to another owner.** Its PRs, notes and labels stay attached and the new name shows. (Task 6)
3. **The author or reviewer deleted their GitHub account** (`"user": null`). Sync must succeed. (Task 4)
4. **A repository has over 100 open PRs and one on page 2 is merged.** Page 1 is unchanged, but the merge must still be noticed. (Task 6)
5. **The network drops between the PR list and the reviews.** No PR may be wrongly closed or lose reviews, and the next sync must catch up. (Task 6)

## File Structure

```text
src-tauri/
  build.rs                      command allow-list
  capabilities/main.json        what the window may call
  migrations/0001_initial.sql
  src/main.rs, lib.rs           entry point, wiring, window creation
  src/domain/                   error.rs, pull_request.rs (types + review rules), repository.rs, customization.rs, settings.rs
  src/infrastructure/github/    client.rs (HTTP, paging, retry, limits), dto.rs (JSON to domain)
  src/infrastructure/persistence/  database.rs, repositories.rs, pull_requests.rs, customizations.rs, labels.rs, settings.rs, account.rs
  src/infrastructure/credentials.rs
  src/application/              context.rs, connection.rs, sync.rs, scheduler.rs
  src/commands/                 thin, validating Tauri commands
src/app/
  core/                         models.ts, backend/ (Tauri + fake), stores/, time.ts
  shared/                       small presentational pieces
  features/dashboard, features/pull-requests, features/settings
e2e/                            mock GitHub server + driver for the real desktop window
```

---

### Task 1: Desktop shell that launches

**Files:** Create the Angular workspace in the project root, `src-tauri/**`, `.gitignore`. Delete generated sample content.

**Interfaces:** Produces `prflow_lib::run()`, npm scripts `start`, `build`, `test`, `tauri`.

- [x] Generate Angular with routing, plain CSS, no SSR, no git. Add `@tauri-apps/cli`, `@tauri-apps/api`.
- [x] Create `src-tauri` with `frontendDist: ../dist/prflow/browser`, `devUrl: http://localhost:4200`, CSP `default-src 'self'`.
- [x] Run `npx tauri build --debug --no-bundle`. Expected: `src-tauri/target/debug/prflow.exe`.
- [x] Launch it. Expected: a window titled PRFlow showing the Angular page, and `objdump -p` lists no MinGW DLLs.

### Task 2: SQLite foundation

**Files:** `migrations/0001_initial.sql`, `persistence/database.rs`, `domain/error.rs`.

**Interfaces:** Produces
`Database::open(path: &Path) -> Result<Database, AppError>`, `Database::in_memory() -> Result<Database, AppError>`,
`Database::with<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T, AppError>) -> Result<T, AppError>`,
`AppError { kind: ErrorKind, message: String, retry_at: Option<DateTime<Utc>> }`,
`ErrorKind { NotConnected, Unauthorized, Forbidden, NotFound, RateLimited, Offline, GithubUnavailable, Validation, Storage, Internal }`.

Tables: `monitored_repositories`, `pull_requests`, `requested_reviewers`, `pull_request_reviews`, `pull_request_metadata`, `local_labels`, `pull_request_labels`, `sync_state`, `github_account`, `app_settings`. The last two hold one row each. `FullName` is a generated column; `LastSyncedAt` lives only in `sync_state`. `pull_request_metadata` and `pull_request_labels` reference PRs with `ON DELETE RESTRICT`.

- [x] Tests: `creates_schema_and_enables_foreign_keys` (`PRAGMA foreign_keys` = 1, `user_version` = 1); `reopening_keeps_data`; `reopening_does_not_rerun_migrations`; `backs_up_an_existing_database_before_upgrading` (a second migration leaves `prflow.v1.bak.db` holding the old rows); `failed_migration_rolls_back` (`user_version` unchanged); `refuses_a_database_from_a_newer_version` (kind `Storage`).
- [x] Implement. WAL, `busy_timeout` 5000, `foreign_keys` ON, each migration in its own transaction, `VACUUM INTO` for the backup.

### Task 3: Review rules

**Files:** `domain/pull_request.rs`.

**Interfaces:** Produces `PullRequest`, `Review { id, reviewer: Option<String>, is_bot, state, submitted_at }`, `RequestedReviewer { kind: ReviewerKind, login }`, and
`review_summary(author: Option<&str>, requested: &[RequestedReviewer], reviews: &[Review]) -> ReviewSummary { status: ReviewStatus, reviewers: Vec<ReviewerStatus> }`,
`attention(pr: &PullRequest, summary: &ReviewSummary, me: Option<&str>) -> Attention { waiting_for_review, waiting_for_author, waiting_for_me }`.

- [x] Tests, one per rule under "Review status" above, plus: `later_comment_keeps_an_earlier_approval`; `dismissed_approval_no_longer_counts`; `re_requested_reviewer_counts_as_pending_again`; `bot_comment_leaves_pr_waiting_for_review`; `bot_verdict_counts`; `logins_match_case_insensitively`; `my_unsubmitted_review_is_ignored` (state `PENDING`); `drafts_wait_for_nobody`.
- [x] Implement as pure functions.

### Task 4: GitHub client

**Files:** `infrastructure/github/client.rs`, `infrastructure/github/dto.rs`, `domain/repository.rs`.

**Interfaces:** Produces `GitHubClient::new(base_url: Url) -> Result<Self, AppError>` and async methods taking `&SecretString`:
`authenticated_user(token) -> GitHubUser { id, login, name }`,
`accessible_repositories(token) -> Vec<AccessibleRepository { id, owner, name, is_private, is_archived }>`,
`open_pull_requests(token, &RepoRef, etag: Option<&str>) -> OpenPullRequests`, where `OpenPullRequests` is `NotModified` or `Listed { pull_requests, etag, identity: Option<RepoRef> }`,
`pull_request(token, &RepoRef, number) -> PullRequest`, `reviews(token, &RepoRef, number) -> Vec<Review>`,
`rate_limit(&self) -> Option<RateLimit { remaining, limit, reset_at }>`.

- [x] Tests against wiremock: `sends_version_media_type_and_bearer_token`; `follows_next_links_until_the_last_page`; `never_sends_the_token_to_another_host` (a `next` link to a foreign host gives an error and that host sees no request); `maps_401_to_unauthorized`; `maps_404_to_not_found`; `explains_sso_from_the_403_header`; `exhausted_limit_reports_when_it_resets` (`retry_at` = `x-ratelimit-reset`); `retry_after_is_honoured`; `does_not_call_github_again_before_the_reset`; `retries_502_then_succeeds`; `gives_up_after_three_attempts` (exactly 3 requests); `does_not_retry_401` (exactly 1); `unreachable_host_is_offline`; `sends_etag_and_reports_not_modified`; `keeps_no_etag_for_a_multi_page_list`; `accepts_deleted_accounts`; `token_is_absent_from_debug_output_and_errors`.
- [x] Implement. `per_page=100`, `sort=updated&direction=desc`, 10 s connect and 30 s total timeout, up to 3 attempts, backoff 500 ms then 1500 ms.

### Task 5: Connecting an account

**Files:** `infrastructure/credentials.rs`, `application/connection.rs`, `application/context.rs`, `persistence/account.rs`, `commands/connection.rs`.

**Interfaces:** Produces `trait TokenStore: Send + Sync { load() -> Result<Option<SecretString>, AppError>; save(&SecretString) -> Result<(), AppError>; clear() -> Result<(), AppError> }` with `WindowsTokenStore` and `MemoryTokenStore`; `AppContext { db, github, tokens }`; `connect(ctx, raw_token: String) -> Result<Connection, AppError>`, `disconnect(ctx)`, `connection(ctx) -> Connection { is_connected, login, name, token_rejected }`.

- [x] Tests: `valid_token_is_stored_and_account_shown`; `surrounding_whitespace_is_trimmed`; `rejected_token_is_not_stored` and keeps the previous account; `empty_or_malformed_token_is_refused_without_a_request`; `connection_survives_a_restart`; `disconnect_removes_the_token_but_keeps_local_data`; `connection_json_never_contains_the_token`.
- [x] Implement. Debug builds use the credential name `PRFlow (dev)`, so development never touches the installed app's token.

### Task 6: Repository selection and sync

**Files:** `persistence/repositories.rs`, `persistence/pull_requests.rs`, `application/sync.rs`, `commands/repositories.rs`, `commands/pull_requests.rs`.

**Interfaces:** Produces `sync_all(ctx: &AppContext, progress: &dyn Fn(Progress)) -> SyncReport`, `set_monitored(conn, &RepositorySelection, bool, now)`, `list_monitored(conn) -> Vec<MonitoredRepository>`, `list_open(conn, me) -> Vec<PullRequestItem>`, `recent_activity(conn, limit) -> Vec<ActivityItem>`.

Per repository: list open PRs (conditional). Fetch reviews only for PRs whose `updated_at` moved, six at a time. For each PR that left the open list, fetch it once to learn whether it was merged or closed. Then write everything in one transaction. An `Unauthorized`, `RateLimited` or `Offline` error ends the run; any other error is recorded on that repository and the run continues.

- [x] Tests against wiremock and in-memory SQLite: `first_sync_stores_prs_reviewers_and_reviews`; `syncing_twice_creates_no_duplicates`; `unchanged_repository_costs_one_request`; `only_changed_prs_refetch_reviews`; `merged_pr_leaves_the_open_list_with_its_merge_time`; `sync_never_touches_local_customizations`; `failure_keeps_earlier_data_and_records_the_error`; `one_failing_repository_does_not_stop_the_others`; `rejected_token_stops_the_run_and_flags_the_account`; `rate_limit_stops_the_run_with_a_resume_time`; `renamed_repository_keeps_its_prs_and_updates_its_name`; `merge_on_page_two_is_noticed`; `interrupted_sync_changes_nothing_and_the_next_one_catches_up`; `deselected_repository_is_hidden_and_returns_with_its_notes`; `invalid_repository_names_are_refused` (`../x`, empty, `a/b`).
- [x] Implement.

### Task 7: Local customisation

**Files:** `domain/customization.rs`, `persistence/customizations.rs`, `persistence/labels.rs`, `commands/customizations.rs`, `commands/labels.rs`.

**Interfaces:** Produces `set_priority(conn, pr_id, Priority, now)`, `set_notes(conn, pr_id, &str, now)`, `set_blocked(conn, pr_id, Option<&str>, now)`, `set_follow_up(conn, pr_id, Option<DateTime<Utc>>, now)`, `set_labels(conn, pr_id, &[i64])`, `list_labels`, `create_label(conn, &LabelInput, now) -> LocalLabel`, `update_label`, `delete_label`. `Priority { Critical, High, Medium, Low, None }`. `LabelColor { Gray, Red, Orange, Yellow, Green, Teal, Blue, Purple, Pink }`.

- [x] Tests: each value round-trips; `clearing_notes_leaves_an_empty_note`; `unblocking_clears_the_reason`; `label_names_are_unique_ignoring_case`; `renaming_a_label_keeps_its_assignments`; `deleting_a_label_removes_it_from_prs_only`; `unknown_pr_is_not_found`; `limits_are_enforced` (label name 1 to 40, block reason up to 500, notes up to 20 000 characters).
- [x] Implement.

### Task 8: Settings, scheduler and wiring

**Files:** `domain/settings.rs`, `persistence/settings.rs`, `application/scheduler.rs`, `commands/settings.rs`, `commands/sync.rs`, `lib.rs`, `build.rs`, `capabilities/main.json`.

**Interfaces:** Produces `Settings { sync_interval_minutes: u32, stale_after_days: u32, theme: Theme }`; `Scheduler::request_sync()`, `Scheduler::status() -> SyncStatus`, `Scheduler::stop()`; event `sync-status` carrying `SyncStatus { is_running, done, total, current_repository, last_success_at, next_sync_at, error, rate_limit }`.

- [x] Tests: `requests_during_a_sync_run_once_afterwards`; `never_runs_two_syncs_at_once`; `interval_zero_only_syncs_on_request`; `waits_for_the_rate_limit_reset`; `rejected_token_pauses_periodic_sync`; `settings_reject_out_of_range_values`.
- [x] Implement: single-instance guard, window created in Rust with the saved theme, GitHub links opened by PR id after checking the URL starts with `https://github.com/`, scheduler stopped on exit.

### Task 9: Angular data layer

**Files:** `core/models.ts`, `core/backend/{backend,tauri-backend,fake-backend}.ts`, `core/stores/*.ts`, `core/time.ts`, `features/pull-requests/{views,filters,sorting}.ts`.

**Interfaces:** Produces abstract class `Backend` with one method per command; `PR_VIEWS`, `matchesView(pr, viewId, ctx)`, `peopleWithOpenPrs(prs) -> { login, count, repositoryCount }[]`, `applyFilters(prs, filters, ctx)`, `sortPullRequests(prs, sort)`, where `ctx` is `{ now: number; staleAfterDays: number }`.

- [x] Tests: `one_person_across_repositories` (three PRs by Ana in three repositories, all returned together, login case ignored); every view in section 3.4; every filter; filters combine (AND across kinds, OR within one); search hits title, author, repository, `#12` and `12`; stale boundary at exactly the threshold; age boundaries at 24 h and 48 h; priority sort is critical to none, then oldest first; a failed save restores the earlier value and reports the error.
- [x] Implement. `ng serve --configuration demo` runs on `FakeBackend`; no other build contains it.

### Task 10: Pull request list and detail

**Files:** `app.ts`, `shared/**`, `features/pull-requests/**`, `styles.css`.

**Interfaces:** Consumes Task 9. Routes `/dashboard`, `/prs/:view`, `/people/:login`, `/settings`.

- [x] Tests: choosing a person in the sidebar, or an author in a row, shows all their PRs from every repository on one page; table shows every field in section 3.4; choosing a row opens its details; arrow keys, Enter, Escape, `/` and `o` work; priority, labels, notes, blocked reason and follow-up save through the backend; the empty state tells "nothing synced yet" from "no match for these filters".
- [x] Implement. GitHub facts sit on cool neutral surfaces, local annotations on a warm "paper" surface headed "Only on this PC".

### Task 11: Dashboard and settings

**Files:** `features/dashboard/**`, `features/settings/**`.

- [x] Tests: five summary cards show the right counts and open the matching view; review queue order is mine first, then priority, then oldest; first run asks to connect, then to choose repositories; the token field is cleared after connecting; repositories can be searched, toggled, and selected all at once or per owner; labels can be created, renamed and deleted.
- [x] Implement.

### Task 12: Prove it in the real window

**Files:** `e2e/mock-github.mjs`, `e2e/run.mjs`, `README.md`, `docs/architecture.md`, `docs/data-model.md`.

- [x] Drive the debug executable against a mock GitHub: wrong token shows the error; right token connects; repositories are chosen; PRs appear; a note, priority, label and blocked reason survive a restart; a sync with GitHub down keeps the data and shows the error; no stored file contains the token.
- [x] Look at every screen in light and dark, at 1280x800 and 960x600.

### Task 13: Installer

- [x] `npx tauri build`. Expected: `PRFlow_0.1.0_x64-setup.exe`.
- [x] Check its contents, that the release executable starts without development tools on `PATH`, and that it ignores the debug overrides.
- [x] Write installation instructions and release notes.
