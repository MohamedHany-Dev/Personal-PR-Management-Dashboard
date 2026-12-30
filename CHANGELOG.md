# Changes

## Not released yet

- A new look, dark from the start: deeper colours, and an icon with every number and heading. The widget has it too. After the update it is dark even if you had left it at "Same as Windows". You can change that in the settings, under **Appearance**.
- The dashboard shows what became of the pull requests of the last 12 weeks: how many there were in total, how many were merged and closed, how many of each per week, and how long it took from opening to merging.
- A weekly digest sums up the last seven days. **Copy** gives you the text for a chat or a mail.
- People have their picture from GitHub: on the dashboard, in the sidebar, in the lists, and on their own page. Whoever never uploaded one keeps their initials.
- The pictures are kept on your PC, so they are there without a connection too. PRFlow asks GitHub once a day whether they changed.

The first start after the update changes the database, and saves a copy first: `prflow.v3.bak.db`. Earlier versions cannot open it any more after that.

## 0.3.0

- While PRFlow is minimized, a small widget stays on top of your other windows. It shows how many pull requests wait for you, how many are open, and how many still need a review. A click on a number opens that list.
- You can drag the widget anywhere, and it remembers its place. The ✕ closes it until the next time you minimize PRFlow. To do without it, switch it off in the settings.
- Fixed: on the settings page, the whole window could be scrolled a little, sidebar included.

The first start after the update changes the database, and saves a copy first: `prflow.v2.bak.db`. Earlier versions cannot open it any more after that.

## 0.2.0

- Shows the labels that pull requests have on GitHub, in every list and in the details. PRFlow only reads them. Your own labels stay apart, on this PC.
- The "Label" filter finds pull requests by either kind.

The first start after the update changes the database, and saves a copy first: `prflow.v1.bak.db`. Versions 0.1.0 and 0.1.1 cannot open it any more after that.

## 0.1.1

- Asks whose repositories you want to see before you make a token, and opens GitHub's page for the right kind.
- Says why an organization is missing from the list of repositories, and what to do about it. This includes organizations with single sign-on, which GitHub leaves out until you authorize the token.
- Fixed: after replacing the token, the list could go back to what the old one saw.

## 0.1.0

The first version.

- Connects to GitHub with a personal access token, kept in Windows Credential Manager.
- Follows the repositories you choose, of any number of owners.
- Syncs every 5 to 60 minutes, on request, or only on request. It asks GitHub for no more than what changed.
- Shows a dashboard, eleven views such as "Waiting for me", and a page for each person.
- Finds pull requests by title, author, repository or number, and combines filters.
- Keeps your priority, labels, notes, blocked reason and follow-up date for each pull request, on this PC only.
- Goes on working without a connection.
- Light and dark, or the same as Windows.

Not in this version: analytics, Windows notifications for follow-ups, signing in without a token, and automatic updates. The [requirements](PRFlow-Requirements.md) plan these for later.

The installer is not signed, so Windows may warn before it runs.
