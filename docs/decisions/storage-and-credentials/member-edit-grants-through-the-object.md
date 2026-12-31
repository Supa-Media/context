# A member's edit grant is judged by the workspace object on the gateway save (2026-12-31)

A workspace `member` who holds an edit grant on a note or folder may save that note through the app's gateway write
door (`POST /files/write`). The decision is read from the workspace object's own access rows, not Convex's.

## Why

The console grant the app uses is clamped by the person's role (`clampScopes`): a `member` holds `context:read` and
no `context:write`, so the route-level scope gate refused the save before the note route could judge its one path.
Convex's `nodes` and `nodeAccess` rows for workspaces whose notes live in their object have been frozen since
December 26, and the control plane's `memberMayWrite` reads them: a fallback there could allow a revoked grant or
refuse a current one. The object holds the rows that still move, so it answers the question.

## The rule

- **Who:** only a live workspace `member` on the console client (`context_console`), for one whole-note (or sheet)
  update over a version it read (`expectedEtag`). Creating a note, a linked note, moving, copying, archiving, renaming,
  visibility changes and every other write stay editor-only, as `memberWriteCoverage.test.ts` pins in the control plane.
- **Shape:** the path must be canonical (no empty, `.` or `..` segment and no backslash) and the text must carry no
  form block, the same two refusals the control plane's `memberMayWrite` makes.
- **Grant:** `ws.access.edit` in the workspace object asks `rowNames.js` `mayEdit`: the governing row (an exact note
  row, else the deepest folder row above) must name the member with role `edit`. A person grant matches by account id,
  a group grant only through a known group fact and the member's live groups, an address grant only through a known
  address fact. An unknown fact, a missing access set, rules not rendered from that set, a non-object home or a removed
  member all answer false (fail closed).
- **Read too:** the member still has to see the path under the gateway's privacy rules (`canSee`); a hidden path is
  refused `INSUFFICIENT_ROLE`, never handed to the control plane's frozen check.
- **Refusal:** `403 { code: "INSUFFICIENT_ROLE" }` with the control plane's sentence, so a member learns the same
  answer whether the note is view-only, missing, or they hold no grant. An unreachable object answers `503 unavailable`
  (retryable), never an allow.

## What a simplification would cost

- Trusting the session's `rowNames` without asking the object would let a revoked edit grant keep writing while the
  person object still carries `#<noteId>!edit`; `memberWriteRoute.test.mjs` fails on the revoked grant case.
- Letting a member through the route gate without the object's per-path answer would open every write the route
  handles; the header rule and `INSUFFICIENT_ROLE` refusal are checked through the real worker in
  `memberWriteRoute.test.mjs`.
- Treating an unknown group or address fact as a match would grant edit to the wrong member; `memberEditGrant.test.mjs`
  fails on the unresolved fact.
- Judging by rendered rules alone would lose the governing row's note id on a team-based row with a list; the object
  check walks judged rows, as `grantView.js` does.
