# CSV files as an app's tables

SUPA-542, 2026-12-31. Seyi: "an app should be able to define a csv that it uses for functionality, with the
understanding that users can update the values, with input validation, but maybe not the schema/columns". The design
they approved is in @supa, `projects/independent-context-apps/migrate-projects/csv-tables.md`.

An app keeps small, uniform records as rows of a CSV file in the person's own folders. A record that needs its own page,
comments or privacy is a note. An app has no table of its own for either.

- **The manifest declares the file.** `sheets` in `defineApp` (`packages/sdk/app.js`) gives a file name, a version, the
  column that is a row's ID, and each column's type, whether it is required and the values it takes. `beds.csv` also
  means `plot.beds.csv`, beside a single note. Two apps can't declare one name. A sheet's version is kept and upgraded
  with the indexes' (`packages/sdk/installation.js`), so changing one takes a step.
- **Only in the app's own folders.** Anybody may have a `beds.csv` that has nothing to do with the app. The app says which
  paths are its own (`apps/mcp/src/apps/bindings/sheets.js`), and a file of that name anywhere else saves as any CSV does.
- **A column may keep a part of its cell** (`keeps`): the number after a word, or the text before a bracketed mark
  that ends the cell. The file holds all of it, and the row index never sees the rest.
- **One reader.** `packages/sdk/sheets.js` says which rows a file holds and what is wrong with the rest. The gateway
  checks a save with it and the workspace object indexes rows with it, so a row refused in one is never read in the other.
- **A save is refused only for what it made wrong.** A mistake that was there before, or a column the file never had, stops
  nobody from fixing something else. An app's column can't be renamed, removed or written twice, unless it is
  `removable`: one of several shapes the app reads, which a file may move between. A person's own column is kept, and
  never read. A new file a person starts by hand may lack the app's columns until they are given: it has no rows till then.
- **Every save route asks.** A tool's save asks in the host's own stage (`apps/mcp/src/apps/hostStages.js`) and is given
  an ID for each row it adds without one. A row that had none before, a heading perhaps, is never made a row
  by a save. The app's (`live/sheetWrite.js`) lands exactly as typed, because the next save is made from the text the
  person still has, and a row half filled in is let through: it is left out of the index until it is whole. An edit made
  offline that no longer fits is kept on the device with the reason, as any refused save is.
- **With the app off, the file is a plain CSV.** Nothing is checked, and turning it back on deletes nothing.
- **What isn't checked:** a locked file, one over 2,000 rows, 1 MB or 100,000 cells, and the few app saves the
  gateway still hands to the control plane. A wrong row that arrives that way is left out of the index, never read as a right one.

## The row index

The workspace object keeps every declared file's rows (`apps/mcp/src/workspaceStore/sheetIndex.js`), so an app asks
across every folder without opening a file: `sheetRows` and `sheetFlags` on what it is handed (`apps/objectHost.js`), and
`rowsChanged` among its hooks.

- **The file is the truth.** Dropping the index loses nothing. A row is known by its file's permanent ID and its own, so
  moving, renaming or sorting changes nothing.
- **It can be a moment behind, and says so.** A file's text is in the files bucket, which the object can't read, so the
  index can't commit with the save. Each save hands its text over with the version it wrote. An older one arriving last
  is not kept, and a sweep names the files whose newest version nobody handed over, each again only after a minute, so
  one that can't be read holds up nothing.
- **It keeps no text the file no longer shows.** A file saved locked is told as locked, without its text, and its rows go.
  An erased file's rows go with it, in the same change. One in the trash keeps its rows for its way back and answers
  nobody.
- **Nobody has to guess why a row is missing.** `orient { about: "health" }` names each file with rows left out and the
  reason, of the files the reader may open (`src/orient/sheetsFlagged.js`). A file locked on purpose isn't named.
- **It is never behind on who may see.** The reader is judged by the file's place at the moment they ask. A row they
  can't see is not returned, counted or hinted at, the limit below included, and neither is a hidden file that waits.
- **An app hears what changed once a version**: rows added, changed and removed. A file read for the first time, or again
  after a new declaration, is marked `rebuilt`, and an app announces nothing about it.
  What changed while the app was off is marked so too.
- **Limits.** An answer holds 2,000 rows and 3 MB. A question that would look at over 20,000 rows its reader may see, or
  that 8 MB of rows answer, is refused, never cut short: filter it on a column marked `lookup`.

Only what runs inside the object can ask so far, and the signed-in Data API doesn't take a sheet. A check-in's sweep reads
missed files through the app's own (`sheetsBehind` and `sheetRead`), until one asks for every app's itself.

`scripts/sdkSheets.test.mjs`, `apps/mcp/test/declaredSheets.test.mjs`, `sheetIndex.test.mjs`, `sheetsFlagged.test.mjs` and
`objectApps.test.mjs` try all of it with made-up apps.

## Projects' lifecycles, side by side

Projects 0.3.0 declares `lifecycle.csv` (`packages/projects/lifecycleSheet.js`). Both shapes in use fit it, so no file is
rewritten: only `id` and `step` are required, and every column but `state` may go as a file moves from one to the other.
`evidence` and `check_run` may hold a check's receipt, which is never kept in the object, so the rows get a part of each
(`keeps`): the text before the receipt, and how many checks failed.

Each time a sheet is handed over, its steps as read today are held against the
index's rows (`packages/projects/object/lifecycleRowsCheck.js`), and the log event `lifecycle_rows_check` says `same`,
or counts what differs and names the columns, never what a cell says. `apps/mcp/test/lifecycleRowsCheck.test.mjs` tries it.
Two differences are expected: the index reads `waiting on` as `waiting_on`, and of two steps with one ID it keeps the
first and marks the file. The log counts those as `twice`. A checked save can add none. `drawn` says whether the text the
List would get from the rows is today's to the letter, and `sized: false` names a file whose row doesn't say how long it is.

**The switch** (`CONTEXT_LIFECYCLE_ROWS`, `"steps"` in `apps/mcp/wrangler.toml`, `"on"` its first half; unset or anything else is off). On, a sheet's steps are written out from its rows
(`projectSheets.js` `drawnRows`); off, they come from Projects' own copy, `ws_project_sheets`. Both are kept at every save, so
turning it on or off changes only which is read. They say the same but for sheets Projects' copy can't read: a blank first
line, a column's width in the header, `waiting on` for `waiting_on`. From the rows those show their steps, and evidence a person
ended with words like a receipt's (`[check: fails to load]`) loses them there, never in the file. A sheet with a row left out, a blank or locked one, and one past 48,000
bytes are answered from Projects' copy either way, so nobody loses sight of a step the index leaves out. With `"steps"` that copy
answers for no sheet: these are left out, as one past the limit always was, and whoever draws or checks one opens the file.
In production that is one archived file (`unsure`, below).

| Reads lifecycle steps | Under the switch |
|---|---|
| The Projects List, the projects page's diagnosis | Yes |
| The projects table's waiting on and progress, and so whatever reads those two | Yes, as each row is read again |
| The projects table's next step and its due time (the soonest open step), steps in inboxes, names with no inbox, step requests, a check-in's soonest due step (`lifecycleAsks.js`, `ownSteps.js`) | Under `"steps"`; else tables of their own, filled from the text at each save |

Those last are being worked out from the rows too, beside the tables that answer (`stepsKept.js`): after each save of a
sheet, and over every sheet, ten a check-in and then not for an hour, which also shows where who has which inbox moved since the
save. The log event `lifecycle_steps_check` counts what differs and names columns, never a word of the sheet;
`lifecycle_steps_looked` sums up a whole look. When a step began waiting is not in a sheet (a step handed to somebody
else keeps its start), nor whom the save before asked, in what state and due when, which a save needs to tell a new ask from an old
one. Context keeps that for an app: whom a note asked at its last save, since when, and a few words of the app's own that only it reads
(`workspaceStore/lastAsked.js`). It is written at each save, and by the look for sheets not saved since. It is not on the bots'
queue, where an ask is handed over, merged and closed with no save. The table answers for a sheet whose last save isn't kept yet, and
the look counts where the two differ (`last`).
Which save of a sheet was last read, and under which rules, is kept the same way and compared the same way (`read`):
`workspaceStore/lastRead.js`, `sheetsRead.js` in Projects. A sweep holds it against the sheet's row to find a save it has not seen.
Where the record and the table differ, a gateway from before the record wrote the table, so the table's asks are taken and the sheet is
read again. The same text saved again there, or a project parked and taken up again, leaves the two alike: after such a rollback,
let one look finish before `"steps"`.
As a workspace's object wakes, once, both records are filled for every sheet the tables know and the records don't
(`recordsFilled.js`), in one transaction, so a workspace asleep since before they were kept has them too; `lifecycle_records_filled`
counts what was copied, and in `left` what still differs.

`CONTEXT_LIFECYCLE_ROWS = "steps"` answers all of that from the rows (`stepsAnswered.js`): the next step due and the
one waiting longest, who is waited on, a check-in's lines, what a step asks a person, and names with no inbox. `"on"` reads only the
list's steps from them. A sheet's asks are remembered in memory by its version and read again after a save, a move or a change of its project
(`stepsNow.js`), so asking again reads no row of it. A sheet whose rows can't answer for its newest save (one with a step ID twice, or saved a moment ago) is told as its last
save asked, which Context keeps (`workspaceStore/lastAsked.js`): the step, who, since when, until when and what kind of answer
a person owes, without what the step says to do or its names with no inbox. Nobody is woken for one whose newest save wasn't read.
One whose steps reach other bots than were asked at its last save (a person's delegate changed, or a finished project was
taken up again) stays with those asked; the next check-in's sweep hands it over again, which asks the others. Somebody's delegate
changes with nothing of the project saved, so the hourly look notices that one. A save asks by the rows too.
Every step of `projectCosts.workerd.test.mjs` stays within the same limits with it, with `"on"` and off (`LIFECYCLE_ROWS`).

With `"steps"` nothing is told from the tables. They are still written, as the way back, and read for a sheet whose last
save isn't in Context's records yet, or that an older gateway saved since, and by the look. Whoever drops them fills those records first.
A sheet above many projects is read once an answer. A list of 192 projects with 61 three-step sheets reads 5,137 rows from the index and 4,908 from Projects' copy: a row a step
in place of one a sheet (`projectCosts.workerd.test.mjs`).

A save is checked only in a projects folder (`packages/projects/roots.js`). The index keeps every file of the
name, as Projects' own table does, because a note with a project ID is a project wherever it sits.
