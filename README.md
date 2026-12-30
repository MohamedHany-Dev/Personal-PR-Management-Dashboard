# Personal PR Management Dashboard

PRFlow is a Windows app that brings the open pull requests of all your GitHub repositories together. You add your own priorities, labels, notes and follow-ups. They stay on your PC: PRFlow only ever reads from GitHub.

![The dashboard: numbers with icons, charts of the last 12 weeks, the review queue and the weekly digest](docs/images/dashboard.png)

- **One page per person.** Click someone's name or picture to see everything they have open, from every repository.
- **One list for everything**, sorted out by who it waits for: you, a reviewer or its author. It shows the labels from GitHub. You can search it and combine filters.
- **The last 12 weeks at a glance**: what was opened, merged and closed per week, how long it took, and a weekly digest to copy. [How the numbers are counted](docs/data-model.md#what-the-dashboard-counts)
- **Your own layer on top**: priority, labels of your own, notes, why something is blocked, and when to come back to it. A sync never changes any of it.
- **Works offline.** What was synced stays readable, and your own part stays editable.
- **Stays in sight.** Minimize PRFlow or switch to another window, and a small widget keeps your numbers on top of your other windows.
- **Tells you about new ones.** When others open a pull request, Windows shows a notification and PRFlow flashes in the taskbar.

![Everything one person has open, from three repositories](docs/images/person.png)

## The widget

<img src="docs/images/widget.png" width="264" alt="The widget: 5 for you, 16 open, 9 to review" />

It appears when you minimize PRFlow or switch to another window, for example with `Alt` + `Tab`. It goes when you come back to PRFlow.

- Drag it wherever you like, also by a number. It remembers its place.
- Click a number to open that list in PRFlow.
- The ✕ closes it until you have been back in PRFlow. To do without it, switch it off under **Appearance** in the settings.

## Notifications

PRFlow looks for new pull requests with every sync, as long as it is open or minimized. What was opened while it was closed, it tells at the next start.

- Click the notification to open the pull request on GitHub. That also works later, from the notification center of Windows.
- If several are new at once, one notification tells about all of them. A click opens GitHub's list for their repositories, with the newest first.
- PRFlow's button in the taskbar flashes a few times. It stays lit until you open PRFlow.
- Your own are left out, and so is what was there before you chose a repository.
- To do without the notifications and the flashing, switch them off under **Notifications** in the settings.

## Install

You need 64-bit Windows 11 or 10. PRFlow was tested on Windows 11.

1. Run `PRFlow_0.5.1_x64-setup.exe`. It installs for your Windows account only, so it needs no administrator.
2. The installer is not signed, so Windows may warn about an unknown publisher. Choose **More info**, then **Run anyway**.
3. Open PRFlow from the Start menu.

To update, close PRFlow, run the newer installer, and choose **Do not uninstall** when it asks. Your data stays as it is.

## Connect GitHub

On its first start, PRFlow asks whose repositories you want to see. That decides which kind of personal access token you need:

| Owners                        | Kind of token                                                                                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One: you, or one organization | **Fine-grained**, with read-only access to pull requests. Choose the owner on GitHub's page, and all repositories or the ones you want.                                                      |
| Several                       | **Classic**, with the `repo` scope, because GitHub limits a fine-grained token to one owner. Guard it well: PRFlow only reads, but whoever has this token can also change your repositories. |

PRFlow opens GitHub's page for the right kind, with everything else filled in.

Then choose the repositories to follow: one by one, per owner, or all at once. When there are many, each owner has a closed box that shows only what you follow. Click its header to see the rest, or search.

### An organization is missing

In the settings, **Is an organization missing?** above the repositories says what to do with the token you use. These are the reasons:

- **The token covers one owner.** Every fine-grained token does. Of everyone else, GitHub shows it only public repositories. Use a classic token.
- **The organization uses single sign-on.** Choose **Configure SSO** next to your classic token in [your list of tokens](https://github.com/settings/tokens) and authorize it. PRFlow tells you when GitHub leaves an organization out for this reason.
- **The organization has to approve a fine-grained token**, and has not done so yet. Ask one of its owners.
- **The organization does not allow classic tokens.** Then PRFlow can only show it with a fine-grained token made for that organization alone.

## Where your data is

| What            | Where                                                |
| --------------- | ---------------------------------------------------- |
| The token       | Windows Credential Manager, as `github-token.PRFlow` |
| Everything else | The folder `%LOCALAPPDATA%\com.prflow.desktop`       |

For a backup, close PRFlow and copy that folder.

Uninstalling leaves both in place, so a later installation continues where you stopped. To remove them too, tick **Delete the application data** in the uninstaller.

## Keyboard

| Key                | In a list                                          |
| ------------------ | -------------------------------------------------- |
| `↑` `↓` or `K` `J` | Move                                               |
| `Enter`            | Open the details                                   |
| `O`                | Open the pull request on GitHub                    |
| `/`                | Search                                             |
| `Esc`              | Step back: out of a field, then out of the details |

## Develop

You need [Node.js](https://nodejs.org) 24, [Rust](https://rustup.rs) 1.92 or later, and a C toolchain. There are two:

- Microsoft's C++ Build Tools, the usual choice. Installing them takes an administrator.
- GNU, which does not: run `rustup default stable-x86_64-pc-windows-gnu` and put GCC from [WinLibs](https://winlibs.com) on your PATH. PRFlow was built and tested with this one.

Run `npm install` once. After that:

| Command                                 | What it does                                                                                             |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `npm run tauri dev`                     | Starts the app and reloads it as you edit. It has its own token and data, apart from an installed PRFlow |
| `npm run start:demo`                    | Shows the window in a browser, with made-up data, at `http://localhost:4300`                             |
| `npm test`                              | Tests the window                                                                                         |
| `cargo test --lib` in `src-tauri`       | Tests the Rust side                                                                                      |
| `npm run e2e:build`, then `npm run e2e` | Tests the real app from end to end, against a made-up GitHub                                             |
| `npm run tauri build`                   | Builds the installer, in `src-tauri/target/release/bundle/nsis`                                          |

The end-to-end test takes the mouse three times and presses `Alt` + `Tab` once, for the widget. Leave both alone for the minute the test takes, or it stops. It also puts a few notifications into the notification center, and takes them back.

- [How PRFlow is built](docs/architecture.md)
- [What it stores](docs/data-model.md)
- [What changed in each version](CHANGELOG.md)
- [The requirements it follows](PRFlow-Requirements.md)
