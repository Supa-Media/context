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
- **Grant:** `ws.access.edit` in the workspace object asks `rowNames.js` `editVerdict`: the governing row (an exact note
  row, else the deepest folder row above) must name the member with role `edit`. A person grant matches by account id,
  a group grant only through a known group fact and the member's live groups, an address grant only through a known
  address fact. An unknown fact, a missing access set, rules not rendered from that set, a non-object home or a removed
  member all answer false (fail closed).
- **Read too:** the member still has to see the path under the gateway's privacy rules (`canSee`); a hidden path is
  refused `INSUFFICIENT_ROLE`, never handed to the control plane's frozen check.
- **The object's answer is final:** for an object-home workspace, every save the route cannot serve for a member (a
  hidden path, a non-collaborative note such as `activity.md`, an encrypted body, Tex or a sealed chat home, a sheet
  the sheet rules hand back, a size cap, an engine refusal) answers the same `403 INSUFFICIENT_ROLE`, never `409
  not_object`. Only a non-object home is handed to the control plane, where its rows still move.
- **App and control plane fail closed too:** the app treats a named `403 INSUFFICIENT_ROLE` as terminal (`apps/mobile/
  features/console/files/gatewayNoteWrite.ts`, parked by the outbox, never `files.writeNote`), and `memberMayWrite` in
  the control plane answers false on an object-home workspace (`lib/filesFns/memberWrite.ts` `copyStale`), so a direct
  call or an old installed build cannot authorize from Convex's frozen rows.
- **Race with a narrowing:** `ws.access.edit` waits for open marks (`marks.js`, as `grantView.js` does) and answers
  `{edit: false, unavailable: true}` if one is still open, or if no access set is held or the rules held were not
  rendered from it (parity unsettled). A member's `ws.collab.replace` carries `memberEdit: {userId}` and re-checks the
  grant synchronously just before its flush (`collabReplace.js`). An object-held sheet (a `files/<id>.csv` key the
  workspace object itself holds) carries `memberEdit: {userId, path}` into `ws.file.memberPut` (`memberFilePut.js`),
  which re-checks the grant and marks in the same call as its conditional put. A production sheet's bytes are
  bucket-held (`files/<id>.csv` in the files bucket, not the workspace object), so the object cannot write that key:
  a member's save first calls `ws.file.memberHold` (`memberHold.js`), which re-checks the grant and marks and opens a
  short hold in one call, and the gateway then makes the conditional bucket put and releases the hold in a `finally`.
  Every call that could change the grant, the rows, the rules, the members or open a mark (`ws.apply`,
  `ws.mark.open`, `ws.rows.*` writes, `ws.rules.put`, `ws.grantFacts.put`, `ws.members.*`, `ws.write.*` and the
  like) waits while a hold is live, answers `503 busy` if it outlasts the wait, and a new hold is refused while one
  is waiting, so no narrowing can open a mark or push new access between the hold's check and the bucket put. A
  revocation or narrowing mark that arrives before the hold is refused to the member; one that arrives while the
  save runs waits for the put, so it takes effect only after it. A hold left by a gateway that died expires after
  15 seconds. Notes (whole-note and `onlyCurrent`), object-held sheets and production bucket sheets therefore never
  land a write after a revocation or narrowing mark has taken effect.
- **Refusal:** `403 { code: "INSUFFICIENT_ROLE" }` with the control plane's sentence, so a member learns the same
  answer whether the note is view-only, missing, or they hold no grant. When the object cannot tell yet (an open
  narrowing mark still open after the wait, no access set, unsettled parity, an unreachable object, or an object that
  did not serve a member save) it answers `503 unavailable` (retryable), which the app retries rather than parking as
  rejected; the internal `MEMBER_EDIT_UNAVAILABLE` code is mapped to that 503 by the gateway for both whole-note and
  `onlyCurrent` saves, never to `CONFLICT` or `STORAGE_UNSAFE`.

## What a simplification would cost

- Trusting the session's `rowNames` without asking the object would let a revoked edit grant keep writing while the
  person object still carries `#<noteId>!edit`; `memberWriteRoute.test.mjs` fails on the revoked grant case.
- Letting a member through the route gate without the object's per-path answer would open every write the route
  handles; the header rule and `INSUFFICIENT_ROLE` refusal are checked through the real worker in
  `memberWriteRoute.test.mjs`.
- Treating an unknown group or address fact as a match would grant edit to the wrong member; `rowNames.test.mjs`
  fails on the unresolved fact.
- Judging by rendered rules alone would lose the governing row's note id on a team-based row with a list; the object
  check walks judged rows, as `grantView.js` does.
- Letting a named `403 INSUFFICIENT_ROLE` or an object-home `409 not_object` reach the control plane sends the save to
  rows frozen since 2026-12-26; `gatewayNoteWrite.test.ts` fails on the member refusal case and
  `memberWriteRoute.test.mjs` on the `activity.md` and locked-sheet cases.
- Checking the grant only before the engine runs lets a revocation or narrowing mark that lands during the save write;
  `memberWriteRoute.test.mjs` fails on the grant revoked after the door answered (note and sheet), the mark opened
  after the door answered, and the member save the object did not serve, and `rowNames.test.mjs` on the open
  mark, unsettled access and sealed chat homes.
