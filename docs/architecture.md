# How PRFlow is built

PRFlow is one Windows program: an Angular window, a small widget that takes its place while it is minimized or behind another window, and a Rust core. There is no server, and nothing listens on a port.

```mermaid
flowchart TD
    windows["Main window and widget (Angular)<br>src/app"]
    commands["commands<br>checks what comes in"]
    application["application<br>connecting, syncing, when to sync"]
    domain["domain<br>the rules, without any I/O"]
    github["infrastructure/github"]
    persistence["infrastructure/persistence"]
    credentials["infrastructure/credentials"]
    windows -- "28 commands" --> commands
    application -- "event sync-status" --> windows
    commands --> application
    application --> domain
    application --> github --> api[(GitHub)]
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

1. **Ask for two lists at once**, 100 to a page: the open pull requests, and those that are merged or closed. The second one has the latest change first, so PRFlow stops as soon as it reaches what it has read before. The first time, it goes back 12 weeks. With each list goes its ETag from last time, unless the open ones needed more than one page. When GitHub answers "not modified" to both, the repository is done.
2. **Look up the ones that are gone** from the open list without being in the other.
3. **Read the reviews** of pull requests that changed since their reviews were last read, six at a time. Of those that ended before PRFlow knew them, it reads only the last two weeks: the dashboard needs no more. Where an open one waits for a person, PRFlow reads its timeline as well. It shows [who has answered with comments only](data-model.md#what-is-worked-out-not-stored).
4. **Save in batches of 60**, each pull request together with its reviews and answers. Only when all are in does PRFlow close what is gone and note the repository as synced. A sync that is cut short keeps what it had and loses nothing.

If GitHub has a problem with the second list only, the open ones are stored all the same. The rest comes with the next sync.

After the last repository come the **pictures** of everyone on an open pull request or in the recent activity (`application/avatars.rs`). GitHub says where they are, and PRFlow fetches each one small, and at most once a day. For people who never uploaded a picture, GitHub sends a pattern. It is always 420 by 420 pixels, whatever size PRFlow asks for. That is how PRFlow tells it apart, and the window shows initials instead.

The windows hear about every step through the event `sync-status` and then read their lists again.

## The widget

`window.rs` opens it when the main window is minimized or another window has been in front for a quarter of a second. It removes it when the main window is in front again or closes. It is built anew each time, so nothing of it runs while you use PRFlow.

- **Its page** is the same bundle as the main window's. `main.ts` starts it at the path `/widget`, without a router and pages. It counts with the same rules as the lists, `PrOverview`, so the numbers always agree.
- **A click on a number** calls `open_main_window` with the name of a list. Rust passes it to the main window as the event `open-view`, and brings that window to the front.
- **Dragging** starts after four pixels, also on a number. From there on, Windows moves the widget. Once it rests, PRFlow saves its place.
- **The rules for its place** are in `domain/placement.rs`: where you left it, but never outside a screen. The first time, that is the bottom right corner of the screen PRFlow is on.

## New pull requests

After every sync, PRFlow tells about the pull requests that others have opened since the last one.

- **What is new** is found out in `application/sync.rs`. GitHub counts pull requests up. So in a repository that was synced before, an open one is new when its number is higher than all that PRFlow knows. One that was only opened again is not. The first sync of a repository finds nothing new, because all of it was there before.
- **The words** come from `domain/news.rs`: one notification for each sync, without your own pull requests. The notification center shows only the first two lines until you unfold the notification, so these have to make sense by themselves.
- **The notification** is Windows' own, sent by `notification.rs` under the identifier in `tauri.conf.json`. The installer puts the same name on the shortcut in the start menu, and that is where Windows takes PRFlow's name and icon from.
- **A click** is up to Windows. The notification carries a link to GitHub, so it leads there even when PRFlow is closed. Windows would tell PRFlow about a click only while the notification is on the screen, not about one in the notification center. PRFlow uses this for one thing: the flashing stops.
- **The flashing** is Tauri's `request_user_attention`. It does nothing while PRFlow is in front.

## When something goes wrong

| What happens                         | What PRFlow does                                                          |
| ------------------------------------ | ------------------------------------------------------------------------- |
| No connection                        | Tries three times and ends the sync. Tries again after a minute           |
| GitHub has a problem (5xx)           | Tries three times, notes it with the repository and goes on with the next |
| Request limit reached                | Ends the sync, and goes on as soon as GitHub allows                       |
| Token refused (401)                  | Ends the sync and asks for a new token. It does not try again by itself   |
| No access to a repository (403, 404) | Notes it with the repository and goes on with the next                    |
| No access to a timeline (403, 404)   | Goes by GitHub's list of requested reviewers alone                        |
| Organization left out of the list    | Says so above the repositories. GitHub names them in `X-GitHub-SSO`       |
| A picture cannot be fetched          | Keeps the one it has, or initials. Asks again with the next sync          |
| Database cannot be opened            | Shows the window anyway, with the reason                                  |

None of these removes data that was synced before.

## Security

- **The token** goes from the window to Rust once, through `connect_github`. No command returns it. It is stored in Windows Credential Manager, sent only to `https://api.github.com`, and hidden from debug output by its type, `SecretString`.
- **The windows** may call the commands in their own file in `capabilities` and listen to events. For the main window these are 25. For the widget they are 10, and none of them changes your data. Neither window has access to files, programs or the network.
- **Input** is checked again in Rust, whatever a window sends.
- **Pictures of people** are fetched by Rust, without the token, and only from GitHub's own servers, `https://*.githubusercontent.com`. The window gets them as data.
- **Links** open in the browser only when they start with `https://github.com/`. That goes for the link in a notification too.
- **Notifications** take titles as text, never as markup. So nobody can put a button or a link into one by the title of a pull request.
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
| `shared`            | Small parts used in several places, and the charts                                   |

Everything you add yourself is on a violet ground, so you can always tell it from GitHub's data.

**Colours** are in `styles.css`, each with a light and a dark value. Rust gives both windows the theme you chose, and the page follows. What stands for something keeps its colour everywhere: blue is open, green is merged, orange is closed, amber is waiting and time, red is stale.

**The charts** in `shared/charts` need no library. Only the lines are SVG. Dots, columns and words are HTML, so they keep their shape at any width. The mouse and the arrow keys show the numbers of a week, and a hidden table holds all of them for screen readers. The weeks themselves are counted in `features/dashboard/weeks.ts`.

## Tests

| What                                                                 | Where                 |
| -------------------------------------------------------------------- | --------------------- |
| Rules, sync, storage and the GitHub client, against a made-up GitHub | next to the Rust code |
| The windows, used by what is written on them, on a stand-in for Rust | `*.spec.ts`           |
| The real program with its database, Credential Manager and windows   | `e2e/run.mjs`         |

The last one minimizes PRFlow, presses Alt + Tab, moves its widget with the real mouse, and reads its notifications from Windows, all through `e2e/desktop.ps1`. It uses its own data folder and credential, so it never touches an installed PRFlow.

## Worth knowing before you change something

- **Styles need a nonce.** Tauri adds one to the content policy, and `index.html` hands it to Angular as `ngCspNonce`. Without it the window refuses every component's styles.
- **A new command** has to be named in three places: `lib.rs`, `build.rs`, and the file in `capabilities` of the window that calls it. A test compares them.
- **A development build shows no notifications on the screen**, only in the notification center. Windows shows them only for programs that have a shortcut in the start menu.
- **Never build a window while handling an event.** On Windows, that call does not return. `window.rs` does it in a task of its own.
- **Tauri does not know whether PRFlow is in front.** Its page has the focus, not its window, so `is_focused` says no all the time. `window.rs` takes Tauri's events as a hint and asks Windows.
- **The widget never takes the focus**, so it does not interrupt your typing elsewhere. Windows shows no tooltips in such a window. Whatever it has to say must be written on it.
- **The widget has no `shadow`** in `tauri.conf.json`, because that leaves a white band along its edge. Windows 11 rounds its corners because `window.rs` asks for it.
- **`build.rs` works around two limits of the GNU tools**: they cannot take a path with spaces, and they add a second Windows manifest.
- **The name of the credential** is also in `installer-hooks.nsh`, which deletes it on uninstalling. A test compares the two.
