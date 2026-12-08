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
note, so it moves with the project and leaves with an export. A project is
what the Projects List calls one ([folder-lists](../folder-lists.md#a-project-is-anything-with-a-status)),
in a projects folder (`projects/`, `1-projects/`, or the folder doing the
projects job) or in that folder kept under `archive/`, with a `backlog/` folder
seen through: a folder directly in it (its first front note: `about.md`,
`overview.md`, `index.md`, `README.md`), a sub-project folder one level down
whose front note has a `status`, or a note directly in it with a `status`. A
folder named `_…` (`_templates/`) is never one. Code:
`apps/mcp/src/projects/projectPaths.js`.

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
  stored id back. Context alone hands out numbers: an id typed into a new or
  unnumbered project is replaced, so a copied template or project brings no
  duplicate. A save looks for a renamed projects folder only when the path names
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
reads that project's note. The object names only projects the caller may see,
so a hidden project reads as missing.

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

What a "simplification" would cost: a counter outside the object gives two
creates one number (`objectProjectIds.test.mjs`, "concurrent asks never share
a number", and "twenty projects created at once … get twenty different ids");
a save that keeps the writer's text loses a project's identity on a rewrite
(`projectIds.test.mjs`, "a rewrite that drops or changes the id gets the stored
one back"); a backfill that rewrites more than the line fails "only an id line
is added".
