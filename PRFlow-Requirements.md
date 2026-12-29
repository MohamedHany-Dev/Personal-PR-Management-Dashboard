# PRFlow --- Product Requirements & Implementation Plan

**Document type:** Product requirements and technical implementation
guide\
**Project:** PRFlow\
**Version:** 1.0\
**Target platform:** Windows desktop\
**Architecture:** Angular + Tauri + Rust + SQLite\
**Hosting requirement:** None

------------------------------------------------------------------------

## 1. Product Overview

PRFlow is a local-first desktop application for collecting, organizing,
and tracking GitHub Pull Requests across selected repositories.

It is intended to help an individual developer or a small team gain
visibility into PR activity, review queues, blockers, and review
turnaround times.

The application connects to GitHub using a user-provided authentication
method, retrieves PR information through GitHub APIs, and stores
user-specific organization data locally.

PRFlow must run as a normal Windows desktop application. After
installation, the user should be able to launch it from a desktop
shortcut or Start menu without opening an IDE, terminal, or development
server.

### 1.1 Primary goals

-   Collect open Pull Requests from selected GitHub repositories.
-   Show PRs created by the current user and other team members.
-   Show review status, requested reviewers, activity, and age.
-   Let users add local priorities, labels, notes, and blocked status.
-   Identify PRs waiting for review and stale PRs.
-   Provide review timing and workload analytics.
-   Display local desktop notifications for important PR events.
-   Store custom data and preferences locally.
-   Work without a hosted backend, hosted database, or public
    deployment.

### 1.2 Non-goals for the first release

-   Replacing GitHub as the source of truth.
-   Hosting a shared team-wide PR database.
-   Automatically approving, merging, or modifying PRs.
-   Requiring every team member to install PRFlow.
-   Building a public SaaS service.
-   Supporting multiple Git providers in the MVP.

------------------------------------------------------------------------

## 2. Users and Main Use Cases

### 2.1 Primary user

A developer who wants a consolidated view of their own PRs and PRs in
repositories they can access.

### 2.2 Main use cases

1.  Connect a GitHub account.
2.  Select repositories to monitor.
3.  Synchronize open PRs.
4.  Identify PRs waiting for review.
5.  Filter PRs by author, reviewer, repository, and status.
6.  Add personal priority, labels, and notes.
7.  Mark a PR as blocked and record the reason.
8.  Review PR age and review-time analytics.
9.  Receive desktop notifications when relevant PR events occur.

------------------------------------------------------------------------

## 3. Functional Requirements

## 3.1 GitHub Authentication and Connection

The application must allow the user to connect a GitHub account.

### MVP authentication

Use a GitHub Fine-grained Personal Access Token (PAT) as the initial
authentication method.

Requirements:

-   Provide a settings screen for connecting GitHub.
-   Validate the token by calling GitHub's authenticated-user endpoint.
-   Display the authenticated GitHub username.
-   Allow the user to disconnect or replace the token.
-   Never expose the token to Angular components or browser storage.
-   Store the token using an operating-system secure credential store.
-   Request only the minimum repository permissions required.

Recommended initial permissions:

-   Repository metadata: read-only.
-   Pull requests: read-only.
-   Issues: read-only only if issue/label metadata is needed.

The user must select only repositories they are authorized to access.

### Future enhancement

Add a GitHub OAuth/device authorization flow if a smoother connection
experience is required. Keep the GitHub authentication implementation
behind an abstraction so the authentication method can change without
rewriting PR features.

------------------------------------------------------------------------

## 3.2 Repository Selection

The application must:

-   Fetch repositories accessible to the connected account.
-   Display repository owner and name.
-   Allow the user to select or deselect repositories for monitoring.
-   Persist selected repositories in SQLite.
-   Allow manual synchronization of selected repositories.
-   Handle repositories that become inaccessible or are deleted.

For the MVP, repository selection is explicit. Do not automatically
monitor every accessible repository.

------------------------------------------------------------------------

## 3.3 Pull Request Synchronization

The application must fetch PRs from selected repositories.

For each PR, collect available GitHub information including:

-   GitHub PR ID and PR number.
-   Repository owner and name.
-   PR title and URL.
-   Author.
-   Creation timestamp.
-   Updated timestamp.
-   Draft status.
-   Open, closed, or merged state.
-   Requested reviewers.
-   Review records and review states.
-   Head and base branch names.
-   Merge timestamp, when available.

### Synchronization behavior

-   Provide a manual refresh action.
-   Support configurable periodic synchronization.
-   Use a default polling interval of 5--10 minutes.
-   Avoid overlapping synchronization runs.
-   Show the last successful synchronization time.
-   Show errors without deleting previously synchronized data.
-   Respect GitHub API rate limits.
-   Use pagination for API results.
-   Use conditional requests or other supported caching mechanisms where
    practical.
-   Do not require a public webhook endpoint.

### Source-of-truth rule

GitHub is the source of truth for PR data, reviewers, reviews, comments,
and merge state.

SQLite is the source of truth for PRFlow-specific user data such as
personal priority, labels, notes, blocked status, and preferences.

Do not overwrite local customizations during GitHub synchronization.

------------------------------------------------------------------------

## 3.4 PR Dashboard

The dashboard must display relevant PRs in a searchable, filterable
table or list.

### Required PR information

  Field           Description
  --------------- ------------------------------------------------
  PR title        GitHub pull request title
  Author          PR creator
  Reviewer        Requested reviewers and/or review participants
  Repository      Owner and repository name
  Created date    PR creation date
  Last activity   Latest known update
  Review status   Pending, approved, changes requested, or other
  Priority        PRFlow personal priority
  Age             Time since PR creation
  GitHub link     Opens the original PR in a browser

### Required views and filters

-   All monitored PRs.
-   My PRs.
-   Team PRs.
-   Waiting for review.
-   Waiting for my response.
-   Approved but not merged.
-   Changes requested.
-   Draft PRs.
-   Stale PRs.
-   Blocked PRs.

Users should be able to filter by:

-   Repository.
-   Author.
-   Reviewer.
-   Review status.
-   Priority.
-   Custom label.
-   PR age.
-   Draft status.

Users should be able to search by PR title, author, repository, or PR
number.

------------------------------------------------------------------------

## 3.5 Custom PR Management

Users must be able to organize PRs locally without changing GitHub data.

### Priority

Support these priority levels:

-   Critical.
-   High.
-   Medium.
-   Low.
-   None.

### Personal labels

-   Create, rename, and delete local labels.
-   Assign multiple local labels to a PR.
-   Filter PRs by local labels.
-   Do not create or modify GitHub repository labels by default.

Suggested example labels:

-   Backend.
-   Frontend.
-   Bug Fix.
-   Feature.
-   Needs Follow-up.
-   Blocking.
-   Production.

### Personal notes

-   Add and edit notes for each PR.
-   Save notes locally.
-   Preserve notes when GitHub data is synchronized.
-   Allow empty notes to be cleared.

### Blocked status

-   Allow marking a PR as blocked.
-   Allow recording a reason.
-   Allow clearing the blocked state.
-   Display blocked PRs in a dedicated view.

### Follow-up reminders

-   Allow the user to set a local follow-up date/time.
-   Display overdue reminders.
-   Provide a notification when a reminder becomes due.
-   Keep reminders local to the device.

------------------------------------------------------------------------

## 3.6 Review Analytics

The application should calculate analytics from synchronized GitHub
events and PR timestamps.

### Required metrics

-   Average time until first review.
-   Average time until approval.
-   Average time from creation to merge.
-   Number of currently open PRs.
-   Number of PRs awaiting review.
-   Number of PRs awaiting author response.
-   Number of stale PRs.
-   Number of pending PRs per requested reviewer, where data is
    available.

### Pending age groups

Group open PRs into configurable age buckets. Suggested initial buckets:

-   Less than 24 hours.
-   1--2 days.
-   More than 2 days.

### Analytics rules

-   Use UTC timestamps internally.
-   Display timestamps in the user's local timezone.
-   Clearly distinguish calendar time from working time.
-   Do not claim a reviewer caused a delay merely because a PR is
    awaiting review.
-   Explain how each metric is calculated.
-   Exclude draft PRs from review metrics by default, or make their
    inclusion configurable.
-   Handle PRs with no review events without treating missing data as
    zero-duration reviews.

### Important data limitation

GitHub review events can support first-review and approval calculations,
but historical requested-reviewer assignment changes and some timing
details may not be available from a simple current-state PR response.
Store observed synchronization snapshots/events where needed and label
metrics according to the available data. Do not present incomplete
historical data as exact.

------------------------------------------------------------------------

## 3.7 Desktop Notifications

Provide optional local notifications for:

-   A new PR appearing in a monitored repository.
-   A new review on one of the user's PRs.
-   Changes requested on one of the user's PRs.
-   A PR being approved.
-   A PR being merged.
-   A PR exceeding a configured review-wait threshold.
-   A follow-up reminder becoming due.

Requirements:

-   Notifications must be configurable by event type.
-   Allow the user to enable or disable notifications.
-   Avoid sending duplicate notifications for the same event.
-   Store notification/event identifiers locally to support
    deduplication.
-   Do not send notifications for events that occurred before the
    initial synchronization unless explicitly configured.

------------------------------------------------------------------------

## 4. User Interface Requirements

### 4.1 Main navigation

Suggested navigation:

1.  Dashboard.
2.  My PRs.
3.  Team PRs.
4.  Review Queue.
5.  Analytics.
6.  Settings.

### 4.2 Dashboard overview

Show summary cards for:

-   Total open PRs.
-   PRs waiting for review.
-   PRs waiting for author response.
-   Stale PRs.
-   Blocked PRs.

Show a recent activity list and a prioritized review queue.

### 4.3 PR detail panel

When a PR is selected, show:

-   GitHub PR information.
-   Author and requested reviewers.
-   Review status.
-   Repository and branch information.
-   Created and updated timestamps.
-   Link to open the PR on GitHub.
-   Local priority.
-   Local labels.
-   Local notes.
-   Blocked status and reason.
-   Follow-up reminder.

### 4.4 Design direction

-   Modern, minimal developer-productivity interface.
-   Support light and dark themes.
-   Clear visual distinction between GitHub data and local
    customizations.
-   Responsive layout within a desktop window.
-   Keyboard-friendly navigation.
-   Accessible contrast and readable typography.
-   Avoid excessive charts and decorative UI.

------------------------------------------------------------------------

## 5. Technical Architecture

### 5.1 Technology stack

  -----------------------------------------------------------------------
  Layer                               Technology
  ----------------------------------- -----------------------------------
  Desktop shell                       Tauri 2

  Frontend                            Angular

  Desktop/backend commands            Rust

  Database                            SQLite

  Database access                     SQLx or rusqlite

  GitHub integration                  GitHub REST API

  HTTP client                         reqwest

  Serialization                       serde

  Secure token storage                Tauri Stronghold or an OS
                                      credential-store integration

  Notifications                       Tauri notification plugin

  Packaging                           Tauri bundler
  -----------------------------------------------------------------------

Prefer a small modular monolith. Do not introduce microservices.

### 5.2 High-level architecture

``` text
PRFlow Desktop
|
+-- Tauri 2 Desktop Host
|   |
|   +-- Window lifecycle
|   +-- Application menu
|   +-- Desktop notifications
|   +-- Secure credential integration
|   +-- Background synchronization lifecycle
|
+-- Angular Frontend
|   |
|   +-- Dashboard
|   +-- Pull Requests
|   +-- Review Queue
|   +-- Analytics
|   +-- Settings
|   |
|   +-- Tauri IPC client
|
+-- Rust Application Layer
|   |
|   +-- GitHub module
|   +-- Pull Request module
|   +-- Repository module
|   +-- Review module
|   +-- Analytics module
|   +-- Notification module
|   +-- Settings module
|
+-- SQLite
    |
    +-- Monitored repositories
    +-- PR snapshots
    +-- Review events
    +-- Local labels
    +-- PR-label assignments
    +-- PR metadata
    +-- Reminders
    +-- Sync state
    +-- Notification history
```

### 5.3 Suggested project structure

``` text
prflow/
|
+-- src/
|   +-- app/
|   |   +-- core/
|   |   +-- shared/
|   |   +-- features/
|   |       +-- dashboard/
|   |       +-- pull-requests/
|   |       +-- review-queue/
|   |       +-- analytics/
|   |       +-- settings/
|   |
|   +-- assets/
|
+-- src-tauri/
|   +-- src/
|   |   +-- main.rs
|   |   +-- commands/
|   |   +-- application/
|   |   +-- domain/
|   |   +-- infrastructure/
|   |   |   +-- github/
|   |   |   +-- persistence/
|   |   |   +-- credentials/
|   |   |   +-- notifications/
|   |   +-- lib.rs
|   |
|   +-- capabilities/
|   +-- icons/
|   +-- migrations/
|   +-- tauri.conf.json
|
+-- docs/
|   +-- requirements.md
|   +-- architecture.md
|   +-- data-model.md
|
+-- README.md
```

------------------------------------------------------------------------

## 6. Local-First and Offline Requirements

PRFlow must not require a hosted backend or hosted database.

### Local execution

-   The Angular frontend is bundled into the Tauri application.
-   Rust executes locally as part of the desktop application.
-   SQLite is stored in the user's application data directory.
-   GitHub API calls are made directly from the local Rust application.
-   No public server or domain is required.

### Database location

Use the operating system's application-data directory through Tauri's
path APIs.

Do not store the production database inside the installation directory
or bundled application resources.

### Offline behavior

When GitHub is unavailable:

-   The application should still open.
-   Previously synchronized PR data should remain visible.
-   Local labels, priorities, notes, and reminders should remain usable.
-   Show the last successful synchronization time.
-   Show a clear synchronization error.
-   Retry only according to a controlled retry policy.

### Data safety

-   Use SQLite migrations.
-   Enable foreign keys.
-   Use transactions for multi-table changes.
-   Back up the local database before destructive migrations where
    practical.
-   Provide a manual export/backup option in a later release.

------------------------------------------------------------------------

## 7. Security Requirements

-   Never embed a GitHub PAT in the Angular bundle.
-   Never commit credentials to source control.
-   Never log access tokens.
-   Use the minimum required GitHub permissions.
-   Store credentials using an OS-protected credential store.
-   Validate all Tauri IPC inputs.
-   Keep Tauri capabilities as restrictive as possible.
-   Do not enable broad filesystem or shell access without a specific
    need.
-   Open external GitHub links using the approved external URL
    mechanism.
-   Do not expose a local HTTP server unless there is a demonstrated
    requirement.

### Authentication implementation note

A fine-grained PAT is the simplest MVP authentication method. The user
manually creates it and provides it to the application.

The token must be stored through a secure credential mechanism, not in a
normal SQLite table or browser local storage.

A future OAuth/device flow can improve the connection experience.

------------------------------------------------------------------------

## 8. Data Model --- Initial Proposal

### MonitoredRepository

-   Id
-   Owner
-   Name
-   FullName
-   IsEnabled
-   LastSyncedAt

### PullRequest

Stores the latest synchronized GitHub representation.

-   GitHubId
-   RepositoryId
-   Number
-   Title
-   AuthorLogin
-   HtmlUrl
-   State
-   IsDraft
-   CreatedAt
-   UpdatedAt
-   MergedAt
-   HeadBranch
-   BaseBranch
-   LastSyncedAt

### PullRequestReview

-   GitHubReviewId
-   PullRequestGitHubId
-   ReviewerLogin
-   State
-   SubmittedAt

### PullRequestMetadata

Stores local customizations.

-   PullRequestGitHubId
-   Priority
-   IsBlocked
-   BlockReason
-   Notes
-   FollowUpAt
-   UpdatedAt

### LocalLabel

-   Id
-   Name
-   Color
-   CreatedAt

### PullRequestLabel

-   PullRequestGitHubId
-   LocalLabelId

### SyncState

-   Id
-   RepositoryId
-   LastAttemptAt
-   LastSuccessAt
-   LastError
-   NextPage or relevant cursor state, if needed

### NotificationHistory

-   Id
-   EventKey
-   PullRequestGitHubId
-   NotificationType
-   CreatedAt

Use stable GitHub IDs and repository identity rather than PR title as
identifiers.

The final schema should be validated during implementation, particularly
around review event history and deleted or inaccessible repositories.

------------------------------------------------------------------------

## 9. GitHub API Integration

Use GitHub REST API endpoints.

Initial endpoints:

``` http
GET /user
GET /user/repos
GET /user/orgs

GET /repos/{owner}/{repo}/pulls?state=open

GET /repos/{owner}/{repo}/pulls/{pull_number}

GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews

GET /repos/{owner}/{repo}/pulls/{pull_number}/requested_reviewers
```

Implementation requirements:

-   Use the supported GitHub API version and JSON media type.
-   Handle pagination.
-   Handle `401`, `403`, `404`, `422`, and rate-limit responses.
-   Use conditional requests where supported.
-   Avoid fetching every PR detail on every polling cycle.
-   Do not assume that requested reviewers and actual reviewers are the
    same.
-   Preserve previously fetched data if a temporary API error occurs.

Reference: https://docs.github.com/en/rest

------------------------------------------------------------------------

## 10. Background Synchronization

Use a Tauri-managed background task or managed application state.

Requirements:

-   Start synchronization after the application is initialized and a
    GitHub account is connected.
-   Synchronize immediately on user request.
-   Use a configurable default interval of 5--10 minutes.
-   Prevent concurrent sync jobs for the same repository.
-   Cancel or stop background work cleanly when the application exits.
-   Apply bounded retries with backoff for transient failures.
-   Do not retry authentication or permission failures indefinitely.
-   Update the UI with synchronization progress and results.

Do not create a separate hosted worker or server.

------------------------------------------------------------------------

## 11. Packaging and Distribution

### Target

A Windows desktop application that can be installed and launched without
development tools.

### Required release artifacts

-   Windows installer (`.exe` and/or `.msi`, depending on chosen Tauri
    bundler configuration).
-   Application icon.
-   Application version information.
-   User-facing installation instructions.
-   Release notes.

### Runtime behavior

After installation:

1.  User opens PRFlow from the Start menu or desktop shortcut.
2.  Tauri launches the application.
3.  Angular loads from bundled frontend assets.
4.  Rust initializes SQLite and application services.
5.  The user connects GitHub if not already connected.
6.  The dashboard displays cached data and starts synchronization.

The user must not need to run `npm start`, `ng serve`, `cargo run`, or
any development command.

### Cost and deployment

The application can be built and distributed without paying for:

-   A cloud server.
-   A hosted database.
-   A domain.
-   Application hosting.
-   A Tauri subscription.

Tauri, Rust, Angular, and SQLite are available without a required paid
runtime license for this use case.

Optional costs may include:

-   A Windows code-signing certificate.
-   A distribution or update hosting service.
-   A hosted service if future team-wide synchronization is introduced.

Unsigned installers may show Windows security warnings. Signing improves
trust but is not required to build and run the application locally.

For personal use, the installer can simply be generated and installed on
the same PC.

------------------------------------------------------------------------

## 12. Implementation Phases and Acceptance Criteria

### Phase 1 --- Project foundation

Tasks:

-   Create Angular application.
-   Initialize Tauri 2.
-   Configure Rust application structure.
-   Configure Tauri capabilities.
-   Add SQLite initialization and migrations.
-   Create application shell and navigation.

Acceptance criteria:

-   Application launches as a desktop window.
-   Angular UI loads from the Tauri bundle.
-   SQLite database is created in the application-data directory.
-   Application can be closed and reopened without losing local data.

### Phase 2 --- GitHub connection

Tasks:

-   Implement PAT entry UI.
-   Implement secure credential storage.
-   Validate token using `GET /user`.
-   Display connected account.
-   Implement disconnect and replace token.

Acceptance criteria:

-   Valid token connects successfully.
-   Invalid token shows a useful error.
-   Token is never exposed to frontend storage or logs.
-   Reopening the app retains the connection securely.

### Phase 3 --- Repository selection and PR synchronization

Tasks:

-   Fetch accessible repositories.
-   Allow repository selection.
-   Fetch open PRs.
-   Fetch reviewer and review information.
-   Add pagination and rate-limit handling.
-   Persist synchronized data in SQLite.

Acceptance criteria:

-   User can select repositories.
-   Open PRs are displayed.
-   Manual synchronization works.
-   Previously synchronized data remains available after a failed sync.
-   Repeated synchronization does not create duplicate PR records.

### Phase 4 --- Dashboard and filtering

Tasks:

-   Implement PR table/list.
-   Add search.
-   Add required filters.
-   Add PR detail panel.
-   Add external GitHub link.

Acceptance criteria:

-   All required views are available.
-   Filters can be combined.
-   PR details show current synchronized data.
-   Opening a PR link opens GitHub in the browser.

### Phase 5 --- Local customization

Tasks:

-   Add priority management.
-   Add local labels.
-   Add personal notes.
-   Add blocked status and reason.
-   Add follow-up reminders.

Acceptance criteria:

-   Custom data persists after restart.
-   GitHub synchronization never overwrites local customization.
-   Labels can be created, edited, deleted, and assigned.

### Phase 6 --- Analytics

Tasks:

-   Calculate first-review time.
-   Calculate approval time.
-   Calculate merge time.
-   Add pending age groups.
-   Add reviewer pending counts.
-   Document metric definitions and data limitations.

Acceptance criteria:

-   Metrics are derived from available real data.
-   Missing historical events are handled honestly.
-   Draft handling is consistent and documented.
-   Analytics update after synchronization.

### Phase 7 --- Desktop notifications

Tasks:

-   Configure notification permissions.
-   Detect relevant PR changes.
-   Implement event deduplication.
-   Implement stale PR reminders.
-   Implement follow-up reminders.

Acceptance criteria:

-   Enabled notifications are displayed by Windows.
-   Duplicate events do not produce repeated notifications.
-   Users can configure notification types.
-   Notifications continue to work while the app is open in the
    supported lifecycle.

### Phase 8 --- Release packaging

Tasks:

-   Configure production Angular build.
-   Configure Tauri release build.
-   Add application icons and version.
-   Generate Windows installer.
-   Test installation and uninstallation.
-   Test persistence across application updates.

Acceptance criteria:

-   User can install PRFlow without development tools.
-   Desktop shortcut or Start menu entry launches the application.
-   No terminal or manually started server is required.
-   Local database persists through normal application updates.
-   GitHub synchronization works in the packaged application.

------------------------------------------------------------------------

## 13. MVP Scope

The first usable release should include only:

1.  Tauri + Angular application shell.
2.  GitHub PAT connection.
3.  Repository selection.
4.  Open PR synchronization.
5.  PR dashboard.
6.  Basic filters.
7.  Local priority.
8.  Local labels.
9.  Local notes.
10. SQLite persistence.
11. Manual refresh.

Defer advanced analytics, notifications, OAuth, and automatic updates
until the core workflow is reliable.

------------------------------------------------------------------------

## 14. Engineering Principles

-   Build a modular monolith.
-   Keep GitHub integration behind an application service/interface.
-   Keep UI components independent of GitHub API response structures.
-   Keep local metadata separate from synchronized GitHub data.
-   Use typed request and response models.
-   Use database migrations.
-   Handle API errors explicitly.
-   Respect GitHub rate limits.
-   Keep credentials out of frontend code.
-   Keep Tauri permissions minimal.
-   Make synchronization idempotent.
-   Write tests for synchronization, mapping, persistence, and analytics
    calculations.
-   Avoid introducing unnecessary abstractions before they are needed.

------------------------------------------------------------------------

## 15. Definition of Done

PRFlow v1.0 is complete when a user can:

-   Install the Windows application.
-   Launch it from the desktop without opening an IDE or terminal.
-   Connect a GitHub account securely.
-   Select repositories.
-   View their own and teammates' open PRs from those repositories.
-   Filter PRs by review state and other attributes.
-   Assign local priority and labels.
-   Add personal notes and blocked reasons.
-   Close and reopen the application without losing local data.
-   Synchronize with GitHub without any hosted infrastructure.

**Final product principle:** PRFlow is a local-first GitHub PR tracking
desktop application. GitHub owns the PR lifecycle; PRFlow provides a
personal workflow, visibility, and analytics layer on top of it.
