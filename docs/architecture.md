# How PRFlow is built

PRFlow is one Windows program: an Angular window, a small widget that takes its place while it is minimized, and a Rust core. There is no server, and nothing listens on a port.

```mermaid
flowchart TD
    window["Main window (Angular)<br>src/app"]
    widget["Widget (Angular)<br>src/app/widget"]
    commands["commands<br>checks what comes in"]
    application["application<br>connecting, syncing, when to sync"]
    domain["domain<br>the rules, without any I/O"]
    github["infrastructure/github"]
    persistence["infrastructure/persistence"]
    credentials["infrastructure/credentials"]
    window -- "23 commands" --> commands
    widget -- "10 commands" --> commands
    application -- "event sync-status" --> window & widget
    commands --> application
    application --> domain
    application --> github --> api[(api.github.com)]
    application --> persistence --> db[(prflow.db)]
    application --> credentials --> manager[(Windows Credential Manager)]
```

Everything below the windows is in `src-tauri/src`.

## Who owns what

GitHub owns pull requests, the labels they have there, reviewers and reviews. You own priorities, your own labels, notes, blocked reasons and follow-ups. The two never mix:

- They are in separate tables. See [what PRFlow stores](data-model.md).
- Syncing writes only GitHub's tables. The code that writes yours, `persistence/customizations.rs`, is never called from it.
- PRFlow sends GitHub nothing but `GET` requests.

## How a sync goes

One background task in `application/scheduler.rs` decides when to sync and also does it, so two syncs can never overlap. It takes the repositories one after the other (`application/sync.rs`):

1. **List the open pull requests**, 100 to a page. If the list fitted on one page last time, PRFlow sends its ETag along. When GitHub answers "not modified", the repository is done.
2. **Look up the ones that are gone** from the list, to see whether they were merged or closed.
3. **Read the reviews** of pull requests that changed since their reviews were last read, six at a time.
4. **Save in batches of 60**, each pull request together with its reviews. Only when all are in does PRFlow close what is gone and note the repository as synced. A sync that is cut short keeps what it had and loses nothing.

The windows hear about every step through the event `sync-status` and then read their lists again.

## The widget

`window.rs` opens it when the main window is minimized, and removes it when that comes back or closes. It is built anew each time, so nothing of it runs while PRFlow is open.

- **Its page** is the same bundle as the main window's. `main.ts` starts it at the path `/widget`, without a router and pages. It counts with the same rules as the lists, `PrOverview`, so the numbers always agree.
- **A click on a number** calls `open_main_window` with the name of a list. Rust passes it to the main window as the event `open-view`, and brings that window to the front.
- **Dragging** starts after four pixels, also on a number. From there on, Windows moves the widget. Once it rests, PRFlow saves its place.
- **The rules for its place** are in `domain/placement.rs`: where you left it, but never outside a screen. The first time, that is the bottom right corner of the screen PRFlow is on.

## When something goes wrong

| What happens                         | What PRFlow does                                                          |
| ------------------------------------ | ------------------------------------------------------------------------- |
| No connection                        | Tries three times and ends the sync. Tries again after a minute           |
| GitHub has a problem (5xx)           | Tries three times, notes it with the repository and goes on with the next |
| Request limit reached                | Ends the sync, and goes on as soon as GitHub allows                       |
| Token refused (401)                  | Ends the sync and asks for a new token. It does not try again by itself   |
| No access to a repository (403, 404) | Notes it with the repository and goes on with the next                    |
| Organization left out of the list    | Says so above the repositories. GitHub names them in `X-GitHub-SSO`       |
| Database cannot be opened            | Shows the window anyway, with the reason                                  |

None of these removes data that was synced before.

## Security

- **The token** goes from the window to Rust once, through `connect_github`. No command returns it. It is stored in Windows Credential Manager, sent only to `https://api.github.com`, and hidden from debug output by its type, `SecretString`.
- **The windows** may call the commands in their own file in `capabilities` and listen to events. For the main window these are 23. For the widget they are 10, and none of them changes your data. Neither window has access to files, programs or the network.
- **Input** is checked again in Rust, whatever a window sends.
- **Links** open in the browser only when they start with `https://github.com/`.
- **The content policy** in `tauri.conf.json` allows only PRFlow's own scripts and styles.

Development builds accept three environment variables for the end-to-end test, `PRFLOW_GITHUB_API_URL`, `PRFLOW_DATA_DIR` and `PRFLOW_CREDENTIAL`. Release builds ignore them.

## The windows

| Folder in `src/app` | What is in it                                                                        |
| ------------------- | ------------------------------------------------------------------------------------ |
| `core/backend`      | The one way to the Rust side, and a stand-in for tests and the demo                  |
| `core/stores`       | One store per kind of data. A change shows at once and is taken back if saving fails |
| `features`          | The pages: dashboard, pull requests, settings                                        |
| `shell`             | The sidebar, the sync panel and messages                                             |
| `widget`            | The widget                                                                           |
| `shared`            | Small parts used in several places                                                   |

Everything you add yourself is on a paper-coloured surface, so you can always tell it from GitHub's data.

## Tests

| What                                                                 | Where                 |
| -------------------------------------------------------------------- | --------------------- |
| Rules, sync, storage and the GitHub client, against a made-up GitHub | next to the Rust code |
| The windows, used by what is written on them, on a stand-in for Rust | `*.spec.ts`           |
| The real program with its database, Credential Manager and windows   | `e2e/run.mjs`         |

The last one minimizes PRFlow and moves its widget with the real mouse, through `e2e/desktop.ps1`. It uses its own data folder and credential, so it never touches an installed PRFlow.

## Worth knowing before you change something

- **Styles need a nonce.** Tauri adds one to the content policy, and `index.html` hands it to Angular as `ngCspNonce`. Without it the window refuses every component's styles.
- **A new command** has to be named in three places: `lib.rs`, `build.rs`, and the file in `capabilities` of the window that calls it. A test compares them.
- **Never build a window while handling an event.** On Windows, that call does not return. `window.rs` does it in a task of its own.
- **The widget never takes the focus**, so it does not interrupt your typing elsewhere. Windows shows no tooltips in such a window. Whatever it has to say must be written on it.
- **The widget has no `shadow`** in `tauri.conf.json`, because that leaves a white band along its edge. Windows 11 rounds its corners because `window.rs` asks for it.
- **`build.rs` works around two limits of the GNU tools**: they cannot take a path with spaces, and they add a second Windows manifest.
- **The name of the credential** is also in `installer-hooks.nsh`, which deletes it on uninstalling. A test compares the two.
