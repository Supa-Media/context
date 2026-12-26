# Every source says when it last synced, how many rows, and why it stopped

*2026-11-28, after GitHub's data source stopped silently for about 11 hours
on 2026-11-27. `apps/mcp/src/data/sync/object.js` (`syncLine`),
`apps/mcp/src/data/sync/aboutStatus.js`, and in the app `dataSync.ts` and
`SourcePage.tsx` under `apps/mobile/features/console/files/data/`.*

- **The last good sync is kept beside the last run.** The sync object keeps
  `synced: {at, rows}` from every run that came back ok or partial, where rows are the
  rows the source's sheets hold after that run. A failed or stopped run keeps
  it, so a failure no longer erases when the source last synced.
- **One line per source**, from the object's `status` op: "Last synced:
  <time> · N rows", "Partly synced: <time> · N rows · <what was not
  written>" (a usage sheet nobody has made yet), "Failed: <reason> (<time>)", "Stopped: <reason> (needs
  reconnecting)" for an app (or "needs starting again"), or "Not synced yet:
  started <time>". A re-arm or reconnect clears the stop. The line has words,
  times and counts only, never a key, an installation or a repository name.
- **Shown, never written.** An MCP read of a source's `about.md` carries the
  line as a `sync:` header line, alone or in a batch read (`read_notes`, each
  source's own line, from the same code), asked of the workspace's own sync object for
  a note the reader was already let to read, and given up after 2 seconds. The
  Data page reads the same fields. The object does not rewrite `about.md`:
  it is a person-edited note with collaboration history, and a run's only
  write path is a conditional put of its sheets. An hourly rewrite would race
  editors and add an audit entry per source per hour.

- **Nothing is claimed before it is known** (SUPA-371, 2026-12-24, after
  `data/usage` read "Not synced yet" while it was loading). A source's page is
  the loading mark until its `about.md` is read, which is what says what kind
  of source it is, and "Couldn't load <name>" with Try again when it can't be.
  A read that lands empty and incomplete, or names that `about.md` in
  `missing`, is not an answer: it is asked twice more, then says couldn't
  load. A whole read with none claims no sync. If the folder lists an
  `about.md`, the source says "Its settings can't be read" and the file's row
  opens the note. If it lists none, it says "Last row 2h ago" from its dated
  rows, else "No settings to show", and lists no `about.md`: a note hidden
  from the reader is not listed either, so the two look the same on purpose. A
  refresh that fails takes nothing off the page (`sourceNotes.ts`).
- **"Not synced yet" is the sync's own answer.** Until it comes the line is
  "Checking the last sync". After three failed tries in a row (about 20
  seconds when each fails at once), or 30 seconds with nothing back, it is
  "Couldn't check the last sync" while the remaining tries go on quietly. A
  demo, a workspace with no slug and a missing gateway address have nobody to
  ask, so they say that at once; a self-hosted gateway without the sync
  binding refuses every try and ends there too. The Data page's cards use the
  same words. An app's card with dated rows still says "Last row 2h ago",
  which is true whether or not the sync has answered.
- **A run that dies stops nothing else** (2026-12-24: GitHub's three sheets ran
  @supa's sync object out of memory, the platform gave up on the alarm, and no
  source there synced again). The next hour is set before a run starts. A source
  whose run never ended goes last, and after two such runs is passed over once,
  saying so. Reading any source's status sets a lost alarm again. Sheets are
  parsed a piece at a time (`parseSheetInPieces`): the shared parser's cells held
  about 15 times their text. Test: `apps/mcp/test/dataSyncMemory.test.mjs`.

**What a simplification would cost.** Keeping only the last run hides how
long a failing source has been failing. Writing the status into `about.md`
puts a non-person writer into a note people edit. Dropping the header line
leaves every agent that reads a source unable to see that it stopped, which
is how the 2026-11-27 stop went unnoticed. Test:
`apps/mcp/test/dataSyncStatusLine.test.mjs`. A "Not synced yet" drawn as the default sends people after a
sync that is working. Test: `apps/mobile/__tests__/dataSourceLoading.test.ts`.
