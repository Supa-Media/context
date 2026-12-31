# An app's screens draw with the SDK's controls

SUPA-542, 2026-12-30. An app such as Projects has to be a package that Context
can ship without, so its screens can't import the console. They still have to
look like the console.

- **The SDK holds the contract and the host holds the code.** App screens import
  `@context/sdk/screens`. `packages/sdk/screens/index.d.ts` says what is there.
  `apps/mobile/features/sdk/screens.ts` supplies the app's own design controls,
  and `apps/mobile/sdkHost.js` tells every builder of the console to use it:
  Metro, jest and the Mac app's on-device console. There is one copy
  of each control, so a design change reaches every app, and no wrapper is added
  around it. A host that supplies nothing fails with a sentence.
- **A control goes in only when it fits a second app.** On this date the Areas
  and Meetings screens were typechecked against the contract, and what both
  asked for was added. Dialogs, switches, notices and table rows came with
  Meetings, the first app that needed them (SUPA-543, 2026-12-31); a control
  only Meetings would use stays in its package.
- **Nothing in the controls' contract names an app's fields, statuses or words.**

Copying the design system into the SDK was the other choice. It would have moved
files about 1,200 others import, for the same screens.

Reversing it puts console imports back in the app, and Context stops building
without it. `sdkScreens.test.ts` holds the contract to what the host supplies.

## The console calls an app, never its files

The folder page, the org chart and a bot's panel used to import about forty
names from the Projects screens. They now call one contract in three parts,
`packages/sdk/folder/app.d.ts`, wired in `appReads.ts`, `appItems.ts` and
`appViews.ts` in `folderPage/appHost/`. The only console files that name an app's
package are `bundledApps.ts` and `bundledScreens.ts` in `plugins/`. The second has
a paragraph for each app, read by what draws that app, so no app's page runs
another's code and taking one app out leaves the rest. In the split web build they still share the chunk
of the note and folder views: two chunks that share a module move it into the
first load. One
read of Projects' own is asked by the host that supplies the sheet
(`appHost/unreachedSteps.ts`), through the SDK's `readApp`.

Projects' screens live in `packages/projects/screens`. They were moved there as
they were, into `screens/old`, and are rebuilt on `@context/sdk/screens` one page
at a time: a page is finished when its old files are deleted. A new page may use
the rules in `screens/logic` and never a file in `screens/old`. "Next action" and
"Project controller" (`Checks.tsx`) were the first.

A rebuilt page is drawn in place of its old one for whoever has
`projects.rebuilt-pages` on, staff first and now everyone
(`appHost/eitherPage.tsx`). It has to
draw, open and read what the old one does; `panelRebuilt.test.ts` compares the
two element for element. The switch lives a week, so a page goes to everyone, and
its old files go, within it.

Meetings' pages are rebuilt the same way (SUPA-543). Context's part of each is in
`features/meetings/host/`: the frame, the way back, the keyboard, consent and where
a press leads. It takes what today's page takes, and `hosted.test.ts` compares the
two whole pages. Nothing opens them until their switch exists.

Meetings also draws over every page: that one is recording, and that one was not
saved. Those come from `plugins/bundledEverywhere.ts`, which Context
loads as it opens once those are switched on. An app puts there only what may never be late or missing, since a
recording with nothing on the screen saying so must not happen, and everybody
waits for its bytes. `appBoundary.test.ts` lists every file it may reach.

- **Three parts, not one object.** The console's reads need Projects' query
  before any screen is drawn. One object would make every read import every
  screen, and the screens import the reads, so the modules would load in a loop.
- **The host makes the page's writes.** The app is handed them with their Undo
  and their refusal. One write is the app's own: a project's panel saves its
  lifecycle sheet through `SheetHost`, as the reader. It can name any path the
  reader may change, so this is a convenience and not a permission boundary.
- **The org chart and the people on it are lent.** They belong to Organization,
  so each is optional and Projects works by titles without them.
- **What only Projects needs stays in Projects**: lifecycle sheets, ranks,
  health and pull request lines. Reading notes, statuses, owners, faces and
  rows are what the Areas pages use too, and are in the SDK's contract.

`appBoundary.test.ts` fails when a console file outside those two imports the
package, a Projects screen imports the console, a new page or a rule imports an
old page, or a file is added to `screens/old`. A check that reads the console's
source for a rule (type sizes, colours, typed marks, ghost buttons, window
listeners) reads every app's `screens` too (`scripts/app-screens.cjs`), and `sdk-guard.mjs` refuses a
raw request anywhere in an app's package but its tests: moving code into the app
must not move it out of a rule. Reversing it
puts the forty names back, and no page can be replaced on its own.

## An app shows another's things only if they exist

Dev2, 2026-12-31: "allow apps to talk to each other maybe through folders and
maybe also through tables, but optionally, so they should never depend on each
other ... if it exists, show it here, if it exists show this button". The parts
are `IfFolder`, `IfRows` and `IfAction` (`packages/sdk/together.tsx`).

- **An app asks, and never puts something on another app's page.** So each app
  stays in charge of its own pages.
- **Missing looks the same every time**, whatever the reason, because a page
  that told them apart would tell a reader that something hidden is there.
  A refusal isn't logged on their device either.
- **The app that owns an action owns its button.** The page passes only the note
  it is on. Passing fields would break every page when the form changed.
- **A rename can't slip through.** "If it's missing, draw nothing" would hide
  one, so names come from one committed list, `packages/sdk/offered.json`: a
  stale name doesn't compile, and the check refuses a list that lost a name.
  Dev2 asked what happens when `projects.create` becomes `projects.make`; the
  old name stays in `was` and works.
- **The list is JSON** because TypeScript keeps a JSON file's keys as exact
  names, and because no SDK code may name an app. That is why a column's type is
  a key there (`"title": { "text": true }`).
- **The list only grows.** Nothing takes an offer back yet. Doing so means
  changing the check on purpose, once no app and no phone uses the name.
- **A folder is one layer.** For notes filed in folders of their own, as
  meetings are by month, an app offers its workspace index instead:
  `<IfRows index="meetings.notes" where={{ project: id }} …>`. The index is the
  app's, so it answers only while that app is on, and only for the columns
  offered. Over 240 made-up meetings in twelve folders, one project's five read
  128 rows, 175 after a save elsewhere, and a save costs what it did. The first
  questions in a workspace fill the index: 15,333, 3,595, then 1,891 rows there,
  and more of them in a larger one. The page draws nothing and asks again
  meanwhile.
  `anywhere` in `noteQuery.js`, which skips the folder's own check, is set by the
  code that asks and can't be sent.
- **A page's questions are not joined on the server.** Measured 2026-12-31 over
  172 made-up projects, in rows read, sent apart and in one request: four
  questions on one folder 3,360 and 4,290, eight 8,784 and 8,546, four folders
  1,263 and 1,680. Only the number of statements halves. Don't reopen it
  without new numbers.
- **A list costs the rows it finds, not its folder.** The same day, one
  question with a filter and a limit of five read 1,608 rows, its unchanged
  repeat 55, and the repeat after a save anywhere in the workspace 1,606. So an
  app names the columns a list may be found by (`filter`), `IfRows` doesn't
  compile without the exact value of one, and the workspace keeps which notes
  hold each value of those columns and no other
  (`apps/mcp/src/workspaceStore/noteValues.js`). The same question then reads
  74, and 90 after a save. A save writes nothing more: it marks the note as it
  did, and the next question reads it.
- **That index only finds notes. It never decides who sees one.** Each is
  judged where it is now before it counts toward a limit or a cursor, and the
  gateway judges the page again. Whenever it can't answer for certain (still
  being filled, more than 500 notes with the value, the two sides disagree, or
  a note in the folder has its text elsewhere), the folder is read as
  before. A note whose properties are too large to keep is looked at every
  time. The one difference: where a note's text is missing from the workspace
  altogether, a folder read refuses, and this answers with the others.

Reversing it makes one app import another, and neither can be taken out.
`sdkTogether.test.ts` draws two made-up apps with each thing missing and there;
`scripts/sdkOffers.test.mjs` holds the list. The console's side is
`apps/mobile/features/sdk/together.ts`: it finds a folder by its job in the
listings it holds, so one nobody has listed yet counts as missing, and it asks
nothing again while offline, so what is on the page stays there.
`sdkTogetherHost.test.ts` holds it, and `apps/mcp/test/noteValues.test.mjs`
holds the index to the answers a read of the whole folder gives.
