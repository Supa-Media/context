# Project ids

## Every project has a stable id, `<WORKSPACE>-<n>` (2026-12-07)

Asked by Dev (2026-12-07): pull requests do not say which project they serve,
and a project's path changes when it moves into a sub-project or the archive,
so nothing stable links a pull request back to its project. Dev chose the
format: `<WORKSPACE>-<n>`, like `SUPA-12`. **The number is the identity**; the
prefix is the workspace's name in capitals, a label that follows renames, so a
lookup matches the number under any prefix the workspace has had. Area codes
were ruled out: they would change the id when a project moves.

**Where it lives.** One `id:` line in the front matter of the project's own
note, so it moves with the project and leaves with an export.

**The id is what makes a project** (Dev, 2026-12-07, part 4 of SUPA-182). A
note whose front matter holds one of this workspace's own ids (a label
starting with a letter, a dash and a number: `SUPA-12`; a bare `42` or
`2024-7` is somebody else's field) is a project wherever it sits, and a
folder is one when its front note holds it. Lookup, the Projects List and the
gateway's `/files/projects` read only that. A project that loses its `status:`
still counts, and the List says "No status" on it so its owner fixes it;
moving it to the archive is what takes it off the active List. Code:
`isProjectId` in `apps/mcp/src/projects/projectPaths.js`, and
`apps/mobile/features/console/files/folderPage/projects/projectIds.ts`.

**Only the workspace's own labels count** (Bug Basher's review of context#474,
2026-12-08). An id is the workspace's own when its label is the workspace's
name now, or one its counter has handed numbers out under (the object keeps
each label beside the counter, so a renamed workspace's older ids still
count). `id: ENG-42` from a Linear or Jira import, a ticket template or an
agent filing an issue is that tracker's field: a save leaves it as written
outside a projects folder, and the List and lookup never read it as a
project. A workspace named from a digit gets a `P` before its label (`3m` →
`P3M`), so every label starts with a letter, the one shape the gateway, the
List and the tex contract share.

**A List never goes empty for want of a backfill** (same review). Only an id
makes a project, so a workspace whose projects were never numbered would
open an empty List. The owner's first open of the List, from a connection
with full access (the gate `project_ids` has), runs one pass of the backfill
before it answers (`live/projectListRoute.js`), at most once every ten minutes
per workspace in an isolate. Anyone else (a member, an editor, a team-tier
connection) writes nothing, since the pass writes across the whole context;
their List fills once the owner has opened it or run `project_ids`. The pass's floor counts every own id,
in a projects folder or not, so a number asked for in an area is never
handed out again.

**The shape only hands out ids.** Where a save or the backfill gives a note
its number is the projects folder's shape
([folder-lists](../folder-lists.md#a-project-is-anything-with-a-status)): in a
projects folder (`projects/`, `1-projects/`, or the folder doing the projects
job) or in that folder kept under `archive/`, with a `backlog/` folder seen
through: a folder directly in it (its first front note: `about.md`,
`overview.md`, `index.md`, `README.md`), a sub-project folder one level down
whose front note has a `status`, or a note directly in it with a `status`. A
folder named `_…` (`_templates/`) is never one. The shape no longer decides
membership: a projects-folder note without an id is not on the List until it
gets one.

**Who hands out numbers: the workspace object.** Its counter is a row in the
object's own SQLite (`workspaceStore/projectIdFacts.js`, the `projectIdNext`
facts ask), raised and read in two statements with no await between them, so
two agents creating projects at once never share a number: a Durable Object
runs one request's synchronous code to its end. A counter kept anywhere a read
and its write are two trips apart (a bucket, KV, the gateway) would hand both
the same number. A `floor` keeps numbers already written (by hand, or before
the counter) from being handed out again. Each workspace has its own counter.

**When a project gets one.**

- `write_note`: a project note saved with no id gets the next one in the same
  save. A rewrite that drops or changes the id of a note that had one gets the
  stored id back. Context alone hands out numbers: an id under this
  workspace's label typed into a note that had none, anywhere, or any id typed
  into a projects folder's new or unnumbered note, is replaced, so a copied
  template or project brings no duplicate; another tracker's id elsewhere is
  left as written. A save looks for a renamed projects folder only when the path names
  projects (`Work/Projects/`): asking the folder jobs on every save would cost
  nearly every save a round trip, and the backfill, which does ask, numbers
  the rest.
- An app save (`/files/write`): the same, written just behind the save as a
  merge on the saved version, so the editor's next save keeps it (as date
  properties are stamped).
- The backfill, `manage` action `project_ids` (owner only): every project with
  no id, oldest first by its note's first save, the archive included, numbered
  above every id already written. It writes one `id:` line and nothing else,
  logs `project_ids_backfill` with its counts (never a path), and names numbers
  held by more than one project rather than renumbering them. `dry_run: true`
  only counts.

**Lookup.** `fetch` with `SUPA-12` (or the same number under an old prefix)
reads that project's note, wherever it sits. The object names only projects
the caller may see, so a hidden project reads as missing.

**The panel's pull requests come from the sheet** (part 4 of SUPA-182). A
project's panel lists every row of the GitHub source's
`<data>/github/pull-requests.csv` whose `project` column names its id, titled
and marked from the row ("live" once deployed, "merged" once merged) where
GitHub will not answer. The hand-kept `prs:` line stays only as the fallback for
pull requests from before the labels: its entries the sheet does not name are
drawn after. Code: `folderPage/projects/sheetPrs.ts`. The sheet is read as a
peek through the gateway's `/files/read`, in the workspace's object, which
serves a sheet to a peek alone (an open of one is still the control plane's),
and is kept per workspace's reader; a read that found nothing is asked again
next time (2026-12-08: the SUPA-182 panel said "None linked" while the sheet
named six; every app read of a sheet went to the control plane, and a failed
one was kept for five minutes, by path, across workspaces). Tests:
`projectsPrSheet.test.ts`, `noteReadRoute.test.mjs`.

**Out of scope**, as asked: renumbering after a move or merge, and issue or
ticket ids.

**Every pull request names its project** (Dev, 2026-12-07). Its description
carries one line: `Project: SUPA-12` (several as `Project: SUPA-12, SUPA-40`),
or `Project: none (<why, 10+ characters>)` for work no project covers.
`scripts/pr-project.mjs` checks the format in Fast repository guards, beside
the `Follows:` line, and a description edit that changes it re-runs the
guards. After the merge, `pr-follows-label.yml` labels the pull request
`project:<id>` (one per id), `project:none` or `project:unstated`, and the
GitHub data source keeps those labels as the `project` column of
`pull-requests.csv`: a label, never the body. CI cannot read the workspace, so
an id that names no project is caught from that column, not at merge.

What a "simplification" would cost: deciding membership by the shape again
loses every project kept outside a projects folder (`objectProjectIds.test.mjs`,
"the id is what makes a project", and `apps/mobile/__tests__/projectIdsList.test.ts`);
a save that keeps a typed id lets copied front matter duplicate one
(`projectIds.test.mjs`, "an id: line left blank asks for one…"). A counter outside the object gives two
creates one number (`objectProjectIds.test.mjs`, "concurrent asks never share
a number", and "twenty projects created at once … get twenty different ids");
a save that keeps the writer's text loses a project's identity on a rewrite
(`projectIds.test.mjs`, "a rewrite that drops or changes the id gets the stored
one back"); a backfill that rewrites more than the line fails "only an id line
is added". Numbering any typed id anywhere rewrites other trackers' fields
(`projectIds.test.mjs`, "another tracker's id outside a projects folder is
left as written"); listing any label puts them on the List
(`objectProjectIds.test.mjs`, "only the workspace's own labels make a
project"); a List that never numbers goes empty for every workspace not
backfilled (`projectListRoute.test.mjs`, "a workspace never numbered").

## The id-giving save also starts the lifecycle (2026-12-09)

Asked by Dev2 on 2026-12-08 ("new projects made should automatically always
have a lifecycle tracker"), briefed in @supa `projects/lifecycle-on-create`
(SUPA-191), approved by Seyi and Urkel. The save that hands a project its id
is the one place every new project passes through: an agent's `write`, an app
save, and the `project_ids` backfill. That save now also does three things
(`apps/mcp/src/projects/lifecycleOnCreate.js`).

First, it writes `lifecycle.csv` beside the front note. The file is a copy of
the nearest `lifecycle.csv` above the project, usually the workspace's
`projects/lifecycle.csv`. The copy has the `state`, `by`, `at`, `link` and
`approved` columns, with every state reset. The `brief` step is `active`, or
the first step if there is no `brief`. A "project owner" cell gets the
project's owner. The file is written with one conditional create
(`onlyIf: {absent: true}`), so a file that is already there is never
overwritten, and neither is one a concurrent save made first. A project
under `archive/` or a `_` folder gets no copy. A single-note project
(`projects/x.md`) gets its own copy beside it as `projects/x.lifecycle.csv`,
so the folder's shared `projects/lifecycle.csv` stays the template; the app
reads the same path (Steve Jobs, 2026-12-09, aligning with context#513).

The copy is never seen more widely than the front note. It takes its
folder's tier when that tier is the note's. When the note is a private note
in a team folder, the copy is pinned private before its bytes land. Its
source must be a template the writer may see and no narrower than the copy.

Second, the save fills a blank `owner:` with the writer, naming a bot as its
bot.

Third, the answer names a missing owner, priority (P0 to P4) or builder, and
orient's `about: "health"` lists every project that leaves one out.

`project_ids { lifecycles: true }` is the owner's one-time pass for projects
made before (`dry_run` counts first). It never touches a file that is already
there.

What a "simplification" would cost: a plain put in place of the conditional
create lets a racing save replace a person's own lifecycle
(`lifecycleOnCreate.test.mjs`, "two concurrent saves write one lifecycle" and
"an existing lifecycle.csv is never overwritten"). Copying from any template
lets a private template's words reach a team project ("the copy never
widens").

## A finished lifecycle finishes its project (2026-12-09)

Seyi, 2026-12-09 (via Grok Bot; Hermes's spec in @supa
`areas/operations/notes/auto-done-sync-spec.md`): a project whose live step is
done must show as Done on the Projects page, on its own. When every step of a
project's own `lifecycle.csv` is `done` or `skipped`, its front note gets
`status: finished` and `finished: <day in Eastern time>`
(`apps/mcp/src/projects/lifecycleFinish.js`). A `parked`, `blocked`, `waiting`
or `active` step is open. The rule runs wherever a step closes: the app's
Approve, Skip and Start lifecycle (`projects/lifecycleFinish.ts` beside the
panel), and every sheet a tool call saves through the gateway, a `write` or a
`rows` edit (`projects/lifecycleFinishStore.js`, around the call's store in
`tools/session.js`). The note is saved on the version read, through its
editing history.

It never archives the note, never touches a project under `archive/` or a `_`
folder or the folder's template sheet, and never overwrites a status already
in the Done group (`done`, `finished`, `shipped`, `complete`, `cancelled`,
`live`, …), its date included, so a second completion writes nothing.

What a "simplification" would cost: counting `parked` as closed finishes a
project that is only on hold (`lifecycleFinish.test.mjs`, "a parked, blocked,
waiting or active step is open"); dropping the Done-group check rewrites a
shipped project's word and date on every save ("a Done status is never
overwritten").
