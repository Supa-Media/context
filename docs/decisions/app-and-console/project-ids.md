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
`isProjectId` in `packages/shared/src/workspaceIds.cjs`, and
`packages/projects/screens/logic/projectIds.ts`. Which note gets a
number, and the pass over older projects, are the Projects app's:
`packages/projects/numbering.js`, run by `idWork.js` beside it. The counter, the
reads and the writes are the gateway's, handed over by
`apps/mcp/src/projects/workspace.js`.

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

**A copy is another project** (SUPA-542, 2026-12-30). The app's Copy and
Duplicate put the source's text under a new name without a save, so a copied
project kept the original's ID. Now each app is asked what a copy holds before
it is written (`apps/mcp/src/apps/copyHooks.js`), by the gateway for one note and
by the control plane for a folder. Every copied project gets the next number,
sub-projects included; a sub-project's parent is its folder, so nothing else
is repointed. Which copies count is a save's own rule: any ID in a projects
folder, and elsewhere one under the workspace's name now. So a project under
the name before a rename, copied to an ordinary folder, still keeps its ID. A folder asks for its numbers a batch at a time (100 notes), in
one call to the object. The original is never written. A project with no ID yet
gives a copy with none, numbered like any other later. Where no number comes,
the copy lands with no ID, never with the original's. With Projects off a copy
is exactly its source, as before, and so it is in a workspace whose notes are
not in its object. Pinned by `apps/mcp/test/fileCopy.test.mjs` and
`apps/convex/__tests__/consoleObjectWrites.test.ts`.

**Numbering is explicit.** Opening the List reads the numbered projects a
reader can see. Neither the owner nor a member starts a backfill on open,
even in the background. The object can refresh derived facts within its
read budget. In a workspace that predates numbering, the List may be empty
until the owner runs `manage` action `project_ids` with full access.
Existing IDs still display. New projects still receive an ID on save.

A workspace pass admits up to 2,000 candidates including hidden projects. It
reads the projects folders alone, through the index on the folded path, so how
many other notes a workspace holds doesn't matter: read whole, a workspace of
22,000 notes and about 500 projects was refused as too large (2026-12-31). A
projects folder named with a letter SQLite can't fold is still looked for among
every note, up to 20,000. Fails in `projectIndex.test.mjs`.
The gateway stops starting work after 20 seconds and limits each pass to
100 checks, 32 numbering or lifecycle attempts, 256 maintenance reads and
4 MiB of text. Numbering can also copy a lifecycle alongside each new ID.
Use the returned `after` with the same flags to continue. The next request
checks visibility again and validates the ordered paths and creation times.
If that order changes, restart without `after`. Existing IDs and sheets
are preserved. A denied pass with no progress can be retried after a minute.
The List rejects incomplete answers and responses over 3 MiB.

**Two projects with one number** (SUPA-542, 2026-12-30). A save and a
copy each give a copied project its own number, but not while Projects is off.
Copies made from the app's file menu before that rule kept theirs too. Once a `project_ids` pass has numbered everything, it
looks at the numbers more than one note holds. If the number was given out
before Projects was last turned off, and exactly one of those notes was there by
then, that one is the project and keeps the number, and each newer note is a
copy and gets the next one. Otherwise neither changes and the answer names the
notes: a number typed by hand into an old note makes the older of the two the
wrong one, so age alone is not enough. Nor does anything change when a note in
the trash, a hidden old copy or a note the caller may not see holds the number
too, since that one may be the project; the answer doesn't name it. Only a note
the pass numbers is ever changed, one in the projects folders, and only when its
`id:` line holds the number and nothing else. A copy elsewhere is named, not
changed. While Projects was never turned off and every project has a number,
notes outside the projects folders are not looked at, so a copy there goes
unnamed. Known limit: a project deleted for good and written again by hand while
Projects was off, beside a copy older than that, looks like the copy. Nothing is
settled on a save, on opening the List, or by turning Projects on. The rule is
`packages/projects/repeats.js`; the workspace object keeps when Projects was
last turned off, and the last number given out by then
(`packages/projects/object/projectsOff.js`).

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
object's own SQLite (`packages/projects/object/projectIdFacts.js`, the `projectIdNext`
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
  logs `project_ids_backfill` with its counts (never a path), and gives a certain copy
  its own number, naming the rest (see "Two projects with one number"). `dry_run: true`
  only counts. A single-note request with `path` cannot also request a dry
  run or a workspace lifecycle pass. The tool rejects either combination
  before reading or writing a note.

A preview reads stale facts without refreshing the cache or recording the
workspace as numbered. Only a backfill with notes to number needs the highest
ID. It uses the project index when ready and falls back to the note facts
when the index cannot answer. Hidden projects and IDs outside the projects
folder still raise this floor without exposing their paths.

**Lookup.** `fetch` with `SUPA-12` (or the same number under an old prefix)
reads that project's note, wherever it sits. The object names only projects
the caller may see, so a hidden project reads as missing.

**The panel's pull requests come from the sheet** (part 4 of SUPA-182). A
project's panel lists every row of the GitHub source's
`<data>/github/pull-requests.csv` whose `project` column names its id, titled
and marked from the row ("live" once deployed, "merged" once merged) where
GitHub will not answer. The hand-kept `prs:` line stays only as the fallback for
pull requests from before the labels: its entries the sheet does not name are
drawn after. Code: `packages/projects/screens/logic/sheetPrs.ts`. The sheet is read as a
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
"the id is what makes a project", and `apps/mobile/__tests__/apps/projects/projectIdsList.test.ts`);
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
project"). `projectListRoute.test.mjs` checks that opening the List as
owner leaves unnumbered notes alone.

## The id-giving save also starts the lifecycle (2026-12-09)

Asked by Dev2 on 2026-12-08 ("new projects made should automatically always
have a lifecycle tracker"), briefed in @supa `projects/lifecycle-on-create`
(SUPA-191), approved by Seyi and Urkel. The save that hands a project its id
is the one place every new project passes through: an agent's `write`, an app
save, and the `project_ids` backfill. That save now also does three things
(`packages/projects/lifecycleWork.js`).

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
