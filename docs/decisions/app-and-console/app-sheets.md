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
- **One reader.** `packages/sdk/sheets.js` says which rows a file holds and what is wrong with the rest. The gateway
  checks a save with it and the row index that follows will read rows with it, so a row refused in one is never read in the other.
- **A save is refused only for what it made wrong.** A mistake that was there before, or a column the file never had, stops
  nobody from fixing something else. An app's column can't be renamed, removed or written twice, unless it is
  `removable`: one of several shapes the app reads, which a file may move between. A person's own column is kept, and
  never read. A new file a person starts by hand may lack the app's columns until they are given: it has no rows till then.
- **Every save route asks.** A tool's save asks in the host's own stage (`apps/mcp/src/apps/hostStages.js`) and is given
  an ID for each row it adds without one. A row that had none before, a heading perhaps, is never made a row
  by a save. The app's (`live/sheetWrite.js`) lands exactly as typed, because the next save is made from the text the
  person still has, and a row half filled in is let through: it is left out of the index until it is whole. An edit made offline that no longer fits is kept on the device with the reason, as any refused save is.
- **With the app off, the file is a plain CSV.** Nothing is checked, and turning it back on deletes nothing.
- **The index comes next.** The workspace object will keep every declared file's rows, so an app asks across every folder
  without opening a file. Until then an app gets nothing from a declaration but the check.
- **What isn't checked:** a locked file, one over 2,000 rows, 1 MB or 100,000 cells, and the few app saves the
  gateway still hands to the control plane. A wrong row that arrives that way is left out of the index, never read as a right one.

`scripts/sdkSheets.test.mjs` and `apps/mcp/test/declaredSheets.test.mjs` try all of it with a made-up app. No shipped app
declares a sheet yet, so no save changes.
