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

## Projects' lifecycles

Projects 0.3.0 declares `lifecycle.csv` (`packages/projects/lifecycleSheet.js`). Both shapes in use fit it, so no file is
rewritten: only `id` and `step` are required, and every column but `state` may go as a file moves from one to the other.
`evidence` and `check_run` may hold a check's receipt, which is never kept in the object, so the rows get a part of each
(`keeps`): the text before the receipt, and how many checks failed.

Everything that reads lifecycle steps in the object reads these rows: the List, the projects page's diagnosis, the projects table's
next step, waiting on and progress (`projectSheets.js` `drawnRows`), and steps in inboxes, names with no inbox, step requests and a
check-in's soonest due step (`stepsNow.js`, `stepsAnswered.js`). There is no switch. A sheet the rows can't tell (a row left out, a
blank or locked one, a step ID twice, one past 48,000 bytes) is opened as a file by whoever draws or checks it.
Evidence a person ended with words like a receipt's (`[check: fails to load]`) loses them in the rows, never in the file.

**What a sheet can't say, Context keeps.** A save must tell a new ask from an old one, and when a step began waiting: a step handed to
somebody else keeps its start. So Context keeps for an app whom a note asked at its last save, since when, and a few words of the
app's own that only it reads (`workspaceStore/lastAsked.js`), and which save was last read, under which rules
(`workspaceStore/lastRead.js`). It is not on the bots' queue, where an ask is handed over, merged and closed with no save.

- A sheet's asks are remembered in memory by its version and worked out again after a save, a move or a change of its project, so
  asking again reads no row of it.
- A sheet whose rows can't answer for its newest save is told as its last save asked: the step, who, since when, until when and what
  kind of answer a person owes, without what the step says to do or its names with no inbox. Nobody is woken for one whose newest
  save wasn't read.
- One whose steps reach other bots than its last save asked (a delegate changed, or a finished project was taken up again) stays
  with those asked; the next check-in's sweep hands it over again, which asks the others. A changed delegate saves nothing of the
  project, so an hourly look over the sheets, ten a check-in, notices it (`stepsLook.js`, log event `lifecycle_steps_looked`).

**The five tables these replaced are dropped** (Dev2, 2027-01-01): `ws_project_sheets`, `ws_lifecycle_files`, `ws_lifecycle_asks`,
`ws_lifecycle_unknown` and `ws_step_requests`, as a workspace's object wakes (`oldTables.js`). A workspace asleep or self-hosted may
wake on tables of any older version, so the same transaction first copies into Context's records what they lack, and a copy that fails
or leaves a sheet out drops nothing. The tables then stay, and no sheet is saved for asks or swept, as a save would find nobody asked and
ask them all again. Until a copy works, a sheet whose asks aren't in the records yet is told as asking nobody: no bot is woken for it,
and its check-in lines and next step are blank. It is tried again at each wake and at a check-in, a minute later, then half as often each time, to an hour. `lifecycle_tables_dropped` counts what was copied;
`lifecycle_tables_kept` says it failed. `apps/mcp/test/oldTables.test.mjs` wakes a whole database a released gateway left, and holds that
no bot is asked again. Don't remove `oldTables.js` while such a workspace may still wake.

There is no way back to those tables. A gateway that reads the records (from context#3046, with its `CONTEXT_LIFECYCLE_ROWS` at
`"steps"`, as shipped) runs on without them; an older one, or another setting, would
read every sheet anew and may ask again. A save of a lifecycle that moves a step on writes 3 rows for its steps, from 7, and a first
read of one 49, from 56 (`projectCosts.workerd.test.mjs`).

A save is checked only in a projects folder (`packages/projects/roots.js`). The index keeps every file of the
name, because a note with a project ID is a project wherever it sits.
