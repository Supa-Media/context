# Every project is one row, copied from its notes (2026-12-26)

SUPA-474. Dev2, 2026-12-26: "dont we have a table for our projects? why isnt it just a table query?" Project facts were
spread over eight small tables, none with status, owner and assignee, so each list of projects opened the notes and
worked them out again: 273 of the 365 queries of a bot's check-in.

The project index (`ws_project_index`, SUPA-310) grew into that table. Dev2 approved sixteen columns: id, note, title,
status, priority, due, look_again, progress, owner, assignee, builder, area, ask, next step, step due and waiting on.

- **The notes and `lifecycle.csv` stay the source of truth.** A row is a copy (`apps/mcp/src/projects/object/projectColumns.js`).
  Dropping the table loses nothing. No field of a page changed, and there is nothing to run: each workspace adds the
  columns itself and fills them.
- **A save marks its row in the same write, and a row that is behind is read again before it is used** (`projectRows.js`).
  Three of the four columns no reader is shown make that certain: the note's version the row was filled at, the last update its
  Timeline was read against, and the version of its lifecycle sheet.
- **Who may read a project is never in the row.** Every call judges every row for its reader, so an old row cannot show
  a project to the wrong person. A sheet the reader may not see says nothing of its progress, whom it waits on or
  its next step; the fourth hidden column says which next steps came from the sheet.
- **What can be worked out is not stored:** the path and last save are the tree's, joined by note; who holds a project is
  assignee, then builder, then owner ([project-handoff](./project-handoff.md)); who it goes up to depends on the org chart.
- **A sheet whose newest save has not been handed over is unknown,** never what the one before it said.
- **A sub-project has its own row.** Its parent is the folder its path is in.
- **The fill is spread out,** 40 rows a call and at most one share of a sweep every 10 minutes, because the workspace this
  is for had just been overloaded by row reads. Until every row is filled a reader is told nothing (`null`) and reads the
  notes as before.
- **Compared before it is used** (`projectRowsCheck.js`): on a check-in, at most every 10 minutes, the rows are set beside
  the notes. Each comparison logs `project_table_check`, and a difference `project_index_table_parity` with the columns
  and note ids, never a word of a note. Four comparisons of 174 to 178 projects showed none on 2026-12-26.
- **A check-in, the bots' wakes, work sharing and the limit on standing still read the rows** (`projectStalls.js`
  `fromTable`), and open no project's page. The stall alerts read them too, and open only a project still going, for its
  dated steps. All of them list the projects they always did, so a sub-project is still not among them, and its row is
  not read (`page`): they are most of the rows. When the table answers `null` they read the notes, with the same answer (`projectsFromTable.test.mjs`). One thing
  changed on purpose: a next step that only a lifecycle sheet says is left out for a reader who may not open the sheet.

- **The projects of an area come from the rows** (`orient { area }`, `orient/areaProjects.js`; SUPA-476): one ask,
  `areaProjects`, names the projects whose `area:` is that folder or one inside it, sub-projects too, and only their
  front matter and that of the folders above them is read, for their status words. The gateway judges each path again. The answer also
  stopped listing the whole workspace: it lists the area's own folder, the areas folder's `about.md` notes and first
  three levels, and the metric notes; the roster (`orient { about: "roster" }`) lists the seats and the bots' cards.
  Two things differ from reading every note: a project whose only front note is an `overview.md`, `index.md` or
  `README.md` with no id is no project here, as it is nowhere else in the table, and a Scorecard's `scores.csv` is
  named only in the areas folder's first three levels or in the area itself.

`apps/mcp/test/projectRows.test.mjs` holds each of these, with what was broken to prove it.
