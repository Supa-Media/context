# Nothing that answers somebody goes through every note

SUPA-476, 2026-12-26. Dev2, after a bot's check-in read about a million rows:
build one table with a row per project, make sure "that new calls use these
columns and dont look through the notes", and then: "This isnt just a projects
thing though, should any part of the app every be scanning through notes not
using a table?"

No. A person or a bot waiting for an answer gets it from a table or an index
that holds just the rows wanted.

- **A job may read every note only when every note is what it needs:** building
  the search index, an export, a check that a table still matches the notes.
  It runs in the background or because somebody asked for exactly that, and it
  carries `// note-walk-ok: <reason>`.
- **What a project says is in the projects table.** `about.md` and
  `lifecycle.csv` stay the source of truth, and the table is a copy the
  workspace object can rebuild. `store.facts.projectRows` gives every project
  and `store.facts.projectRowsFor` gives named ones.
- **Who may read something is never kept in such a row.** Each reader passes
  its own `sees`, and every row is judged by it at that moment, so a row that
  is behind can't show a note to the wrong person.
- **A table says when it can't be sure.** The projects table answers null while
  it is being built or a change isn't in it yet. A reader moved onto it keeps
  the way it worked before for that case. A new reader says it doesn't know yet.
- **Changing one note still opens it.** So does showing something a row leaves
  out, such as a project's `done_when`: open the few notes it is needed for.

**The check.** `scripts/check-note-walks.mjs` (Fast Guards, so `pnpm check`
too) finds code in `apps/mcp/src` that goes through every live file or every
note's facts, lists the projects folder, or asks for the project list without
its index. It also reads the query plans `check-do-sqlite-scans.mjs` makes,
because that guard passes a walk of a partial index as bounded, and the index
of live files is every note there is. What was there already is counted in
`apps/mcp/note-walks-baseline.json`, which only shrinks. That count is a list
of work, not of approved walks.

What it cannot see: a walk written in a shape it doesn't know, or SQL built at
runtime. `apps/mcp/test/requestRows.workerd.test.mjs` covers the common
requests whatever their code looks like, by counting the rows they read
([row reads](./row-read-scans.md)).

Reversing it (deleting the check, or raising the baseline) lets the next reader
go through every note again, and each one is cheap until something runs it once
a project or once a bot. `node scripts/check-note-walks.mjs --self-test` holds
each shape it catches and each it leaves alone.
