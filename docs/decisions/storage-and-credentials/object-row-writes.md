# Tree writes go to the workspace object first (2026-11-02)

Decided by the owner, 2026-11-02, choosing "Yes, all tree writes" on "Move saves to write straight to the workspace
object?". Asked "why the heck would we move reads but not writes?" after a save was measured at about 4 to 5 seconds,
most of it control-plane round trips: setting a row's access (median 2.1 s, mostly waiting for the object to catch
up) and recording the note's id (0.9 s), against 1.1 s to write the text itself (production `mcp_entry`, 2026-11-02,
read with the `MCP entry timings` workflow).

## What changes

[Every row write reaches the workspace object](./workspace-object-rows.md) made the object a copy that Convex keeps up
to date: Convex takes every write, and an outbox pushes it across afterwards. That copy step is where a save's
seconds went, and it jammed for a whole afternoon on 2026-11-02. For a workspace whose `home` is `object`, the
direction now flips:

- **The object is the writer of record** for its tree rows, its grant rows and its access rules. A write is one call
  to the object, decided and committed in one transaction there, with the permission check beside it.
- **Convex keeps a mirror, written behind.** The object queues each change it took (an outbox of its own, drained by
  its alarm) and sends it to the control plane (`POST /gateway/rows/mirror`, gateway secret only, the same shape as
  `/gateway/access/mirror`). Convex applies it without opening an outbox entry of its own, so a change never bounces
  back. The mirror is what Convex's remaining readers see until they move to the object, and the rollback.
- **Clocks belong to the object.** The object stamps each row it changes with `at = max(now, held.at + 1)`, and
  remembers that clock (`own_at`) and which fields it changed since Convex last caught up (`own_fields`). The mirror
  sets the Convex row's `objectAt` to that clock. A row Convex still pushes (a writer not moved yet) carries its
  `objectAt`: when it is at least the held `own_at`, Convex has seen the object's writes and the whole row is taken;
  when it is older, the pushed row is taken except for the fields the object owns, so a rename made in Convex still
  arrives while a save's version made in the object is kept. The mirror applies the object's change as an operation
  through Convex's own handlers (the same code the gateway's route ran), so Convex's log and facts stay as they were,
  and it opens no outbox entry, so nothing bounces back. A change Convex refuses is dropped and counted, never
  retried forever: one stuck entry must not hold every later one, which is how the push outbox jammed on 2026-11-02.
  Access versions are minted by the object the same way.
- **A narrowing waits for the mirror; nothing else does.** Taking access away, hiding, moving or deleting answers only
  once Convex has the change, so a reader still on Convex never shows what was taken away (the rule
  `/gateway/access/mirror` already follows). A save's version, size and time, a new note, and anything that only
  widens or keeps access mirror behind and never hold the answer.
- **The gateway's save path makes no control-plane call** for such a workspace: the row lookup, the version record, a
  new note's row and its tier are object calls, and the bucket backup is written behind (`store.defer`), as
  `store/workspaceRouting.js` already says it is.

## First steps that need none of it (2026-11-02)

- An existing note saved without asking for a visibility no longer writes its tier: the write only re-pinned what
  it had, and cost the 2.1 s above on every save (`tools/notes/write.js` `tierKept`; `test/writeKeepsTier.test.mjs`).
- The bucket's backup copy of a save is written behind the response, as `workspace-objects.md` always said: the
  session store never had the request's `waitUntil`, so it was awaited. One key's backup writes still land in the
  order they were made (`store/workspaceRouting.js`; `test/workspaceRouting.test.mjs`, `test/backupBehind.test.mjs`).

## Order of work

The object's write ops, its outbox and the Convex mirror route land first, with saves on them. Access and sharing
writes, file operations (create, move, rename, copy, archive, trash, restore, delete) and the background writers
(trash emptying, purge, old copies, id copies, facts, Tex group homes) then move onto the same ops. Readers move off
Convex's tables in parallel (the app's listing and change feed, the gateway's manifest, names, jobs, id lookups and
binding rules), because each already has the object's rows to read. When nothing reads Convex's node tables for a
workspace on its object, the mirror stops and the tables go, as the switch already plans for its rollback copies.

## What a simplification would cost

Writing the object and Convex side by side from the gateway, both awaited, keeps every save's control-plane round
trip, which is the cost this removes. Letting a narrowing answer before the mirror lands lets the app's Convex listing
show a note its owner just made private. Letting Convex's older push overwrite the object's newer row silently undoes
saves. Tests: added with each step, named in this file as they land.

## The object renders its own rules (2026-11-03)

The first step of moving access writes: the object holds the grant rows and renders the member and guest rules
itself, before anything is judged by them. Every push that carries rules (`lib/rowWatch/drain.ts`) also carries the
**access set** they were rendered from, read beside them (`nodesPrivacy.accessSet`,
`lib/nodes/accessSet.ts`): each row that carries a setting, keyed by its token id (`@#<id>`) and kind, with its base
and its grantees in the `nodeAccess` shape (`{kind, id, role}`), the access version, the private paths still pending
their row, and whether `accounts` grants are honoured and the chat homes sealed here. It rides the round's last
call, once every row of the round is held. The object keeps it in `ws_access` (`workspaceStore/accessRows.js`),
whole, unless it holds a later version, places each record at its own live row's path (the sent path only for a
row it no longer holds), applies the same overlays as `accessRowsOf` with the same `renderAccess`, and records
whether the result equals the rules it holds (`ws.access.state`; `ws.access.check` compares without keeping
anything, for the read-only production run, `Workspace object access parity`). A chunked move part way through is
skipped: its rules name both paths.

Nothing reads the rendered rules yet, and a set the object refuses never fails the push it rides on: the pushed rules
stay the only thing reads are judged by until the access writers move onto `ws.write.access` and the parity report has
stayed equal. A grant taken back is gone from the next set, and an older set never replaces a newer one, so a
replayed push cannot bring it back (`apps/mcp/test/workspaceAccessRows.test.mjs`,
`apps/convex/__tests__/nodes/objectAccessParity.test.ts`).

## Landed: the Convex mirror (`objectAt`)

Convex keeps `nodes.objectAt`, the object's clock of the last change it made to the row. `POST /gateway/rows/mirror` (`functions/lib/gatewayRoutes/rowsMirror.ts`) takes a batch in order and calls `functions/objectRowsMirror.ts` `wrote` per change, built with `internalMutationMirrored` (no outbox entry, no push). A refused or missing row is `{ applied: false, reason }`, never a throw. Tests: `__tests__/objectRowsMirror.test.ts` (keyed write opens no outbox entry; `objectAt` never goes backwards; missing and refused rows; route order, bad body, transient stop). Sabotage: building `wrote` with the watched `internalMutation` fails the outbox case. `objectAt` is outside the object digest (`__tests__/workspaceObjects.test.ts`).

## File operations in the object (2026-11-03)

`apps/mcp/src/workspaceStore/treeOps.js` holds create folder, move and rename, trash, restore and delete over the
object's rows, with the refusals Convex's row move gives (`rowMove.ts`, `rowTrash.ts`, `archiveTwins.ts`,
`sealedChats.ts`), each one synchronous run of SQL so the object commits it whole. A folder move rewrites every path
under it in that one transaction: nothing is chunked, because a workspace's rows fit in its object. A note outside the
trash is never deleted in one step; it goes to the trash, as Convex refuses a keyed delete. Each answer names the rows
it wrote and the ids it removed with their clocks, for the outbox. Rows the object makes take ids `o_` and 32 hex
characters. Whether the caller may see what it moves is the caller's `judge`, built from the rules it holds. Tests:
`apps/mcp/test/treeOpsMove.test.mjs`, `apps/mcp/test/treeOpsTrash.test.mjs`.

## Rows the object makes keep the object's id (2026-11-03)

A row the object makes (a folder a move stands up, a new note) has the object's id, `o_` and 32 hex characters, and
Convex takes it behind under its own `_id`. Convex keeps the object's id as `nodes.objectId` (index
`by_workspace_objectId`), every push names such a row by it (`lib/workspaceObjects/rows.ts` `objectIdOf`, the push's
rows and removals and the whole-copy pages), and a mirrored change finds the row through `lib/nodes/objectIds.ts`
`nodeByObjectId`. A row deleted outright no longer has its `objectId` to read, so the row watch keeps it on the outbox
entry (`goneObjectIds`) and the push removes it under that id. Without the column, a Convex insert would come back to
the object as a second row at the same path. Tests: `apps/convex/__tests__/objectRowIds.test.ts` (sabotage: naming the
row by `_id` fails two cases, dropping `goneObjectIds` fails one).

## Access writes in the object (2026-11-03)

`ws.write.access` (`apps/mcp/src/workspaceStore/accessWrite.js`) decides a row's access in the object: its base
(`private` | `team` | `inherit`), its grantee list replaced or added to, or both, with `setAccessRow`'s refusals
(`CONFLICT` on a stale `expectedVersion`, `FORBIDDEN` for a list change by anyone but an owner, any change by a
`member`, or the sealed chat homes by any client but theirs, `NOT_FOUND` for `accounts` outside the pinned workspace
or at edit). It mints the access version (`max(now, held + 1)`), writes the row's record in `ws_access`, renders the
member and guest rules and keeps them as the rules reads are judged by, in one transaction with the mirror's entry.
It answers `NOT_READY` until the object's own rendering has been shown equal to Convex's at the version it holds
(the parity recorded on each push) and `NO_ROW` where no row stands yet; the gateway takes either as "ask the
control plane" and nothing else (`apps/mcp/src/store/objectAccess.js`). The gateway's tier-only changes go there
first; grantee lists and handle resolution stay on the control plane for now.

The mirror (`functions/objectAccessMirror.ts`, op `access` on `/gateway/rows/mirror`) applies the object's change,
not its whole row: the base only when the object changed it, and the grantees it added and took off, onto the list
as Convex holds it. A writer still on Convex can change the same row before the mirror lands; replacing with the
object's list would bring back a grant that writer took away. Convex's version goes to the object's when Convex had
seen nothing the object had not (`baseVersion`), else one above it with an access push queued, so the object takes
the merged set. The object never takes rules or a set at or below a version it minted, so a push read before its
own write landed cannot undo it. The same holds when the row comes out of the mirror other than the object's record (2026-12-23, SUPA-93 step
1): Convex's access set sends a share link's named reader as one of the row's grantees, an object write that sets the
list (or inherit) takes it off, and Convex leaves a share as it is. Taking the object's version there left the two
judging that row differently with no push able to level them; the mirror now goes one above with a push. The access
parity run's `resync` does the same for a set an object already holds that way (`heldDetail` `minted:same`).
Tests: `objectAccessMirror.test.ts` ("a share grant Convex keeps"), `workspaceObjectAccessParity.test.ts`.

**A narrowing answers before the mirror lands** (`WAIT_FOR_MIRROR` false), for the owner's bar of 0.1 s for every
read and write (2026-11-03; asked on the thread's card, recommended, reversible by the constant). Every gateway read
is judged by the object, which has the change at once. What it costs: for about the mirror's round trip a reader
still on Convex (the app's Convex listing) may show what was just taken away; that window closes as those readers
move to the object. Tests: `apps/mcp/test/accessWrite.test.mjs`, `apps/mcp/test/objectAccessWrite.test.mjs`,
`apps/convex/__tests__/objectAccessMirror.test.ts` ("a tier change from an object behind Convex keeps the list as
Convex holds it").

## A stopped copy is not sent changes (2026-12-25)

Only enable `CONTEXT_SKIP_STOPPED_MIRROR` after verifying the replay and reader prerequisites. Its default is off.
With `files.tree-copy-stopped` on for a workspace, the control plane skips each change as `stopped`. When enabled, the object
believes that answer for 60 seconds (`workspaceStore/mirrorFlush.js`) and sends only the changes the control plane
still writes a record for: a removed account's grants, and a trash, restore, move or visibility change a person asked
for, which have audit lines. The rest are answered in the object as the control plane would answer them. The time is
short because nothing replays what was skipped, so turning the flag off again leaves at most that much more behind.
What a simplification would cost: not queueing at all loses those audit lines, and a mark with no end never notices the
copy resuming. The alarm step stays until those records have another way there.

## Keeping a push in step with the object (2026-12-24)

The object and the control plane each change access, and each hears of the other's changes a little later. The object
keeps every push and then lays its own recent changes over it, in the same transaction
(`apps/mcp/src/workspaceStore/pushBehind.js`). The rules it settled on:

- **Laying over only takes access away.** A change made here is judged by its effect on who sees the row, for members
  and for guests, not by its name: a return to `inherit` may narrow or widen. One that would show a row to anyone the
  push does not is left out, and the control plane's setting stands.
- **What is laid over** is every access change still queued for the control plane, and those it took since two seconds
  before the push was read (its clock may run ahead, as a mark allows). Taken changes are kept ten minutes
  (`ws_mirror_taken`). Only the last word on each row counts: one closed and opened again here is not closed by the first.
- **A push is compared at the paths it was sent with**, so a row moved here is not a difference and the object goes on
  deciding access. The rules are then rendered here, each row at its path now.
- **Where the two renderings differ**, each path takes the narrower of the rules sent and the object's own rendering.
  Where rules are kept without a set (a push in several calls sends its set last, and a set may be refused), only the
  rows this object moved or closed are treated so. Moved means every path a row had since those rules were read,
  trash and restore included: one renamed and renamed back stands where the set has it, and they may name it elsewhere.
  Moves are kept as long as access changes are, for this. A row in the trash that such rules do not name is treated so too.
- **Until a push's set lands, the object does not decide access.** While the rules held are newer than the set, access
  changes and moves go to the control plane, as they do after a refused set: a rendering from the older set would be
  refused, or would undo what those rules say. A restore works on the rules held.
- **A row the two hold at different paths is on record** (`ws_apart`, `apartRows.js`), one record a row with no time
  limit, and reads by the narrower of its two places in every rendering. The record ends when the control plane takes
  a move of that row or names it where the object has it, or when it no longer has the row. A folder gone in the
  object alone keeps its record, or is given one when the move that emptied it is not taken: it is the same row when its
  name is used again, and the control plane may move it yet. What only a record closes is left out
  where a move, a new note or a tier is judged (`accessRows.js` `memberRules`), so a row takes a setting of its own
  there. One made while the control plane keeps no copy (`files.tree-copy-stopped`) counts only under rules without a
  set, until any change is answered otherwise.
- **Two folders at one name here** are two in the control plane: the one on record, and its own at the name that one
  was given. What a push or a taken change names in its own is on record at that path, and the rest is the first
  folder's, so the two are told apart when the name is moved again.
- **A path two rows share** reads by the narrowest of what each would read as, its folder included. A folder the object
  made is not a second row beside what the control plane names there, unless it is on record elsewhere: a set names it by
  its Convex `_id`, which the object does not hold.
- **The object asks for a fresh push** when it left a change out, changed the set, or the renderings differed, so a row
  held narrower than the control plane has it is put right. The ask is a `narrowBases` of no rows against a version the
  control plane never holds. Five in a row at most, counted afresh once a push needed no other.

What a simplification would cost: rules name rows by path, so a push kept as sent speaks of the paths of the moment it
was read; and a change laid over by its name alone can undo a later one the control plane made. Tests:
`apps/mcp/test/pushBehindObject.test.mjs`, `apps/mcp/test/apartRows.test.mjs`, and `objectAccessMirror.test.ts` for the ask.

## Trash and restore are object writes; the tree mirror (2026-11-03)

`ws.write.trash` and `ws.write.restore` (`apps/mcp/src/workspaceStore/treeWrites.js`) run `treeOps` in one object
transaction and answer with one `tree` change: the moved root, any folders stood up, and any rows retired. Convex
takes it through `objectRowsMirror.tree` (`lib/nodes/mirrorTree.ts`), which plans the whole change before writing,
revives or adopts folders by `objectId`, patches the moved root (and, on stored paths, every descendant, refused
past 500), and runs the same follow-ups a Convex-side move runs. Trash narrows and waits for the mirror; restore
does not widen, because **a restore only returns a note to the name it came from**: `from` must be
`.context/trash/<stamp>/<to>`. Letting the caller pick the name would let a member who can see a trashed private
note put it somewhere the team can see. The test is `treeWrites.test.mjs` ("a restore to another name").

While the mirror is in flight, Convex may still push rows the move just changed. Each row the object changes claims
the fields it changed (`own_at`, `own_fields`); a push that disagrees with a claim is skipped, a push that agrees
releases it, a row the object retired stays retired, and a snapshot never drops a row with a live claim
(`rows.js`, tested in `workspaceRowsOwnership.test.mjs`). Dropping any of these lets a stale push undo a move.

## What comes back from the trash keeps its access (2026-12-24)

A trashed row keeps its access record, and rules name rows by path. So a restore judges the caller by the rules as they
stood when the row was trashed (`rulesAsTrashed`, which the Trash list already used), and keeps the rules again once the
row is back, in the same transaction (`apps/mcp/src/workspaceStore/trashRules.js`): rendered from the access set, or,
where this object does not render its own, the rules held with each trash name's rule at the name it returned to. A row
with an access record and no rule is private until the next push. The caller is judged once more by those rules before
the restore commits.

A folder with an access setting stays when its last note is trashed, though a move or trash otherwise removes a folder
it empties: the setting is what that note comes back to. The cost is an empty folder left in the tree for its owner.

A note with no setting of its own is read by a folder above it, and that folder may be moved, trashed or remade while
the note is in the trash. So a trash records the nearest folder above with a setting, by its id and path
(`trashCovers.js`, table `ws_trash_covers`). While that folder stands there with a setting, the note follows it, as a
live note does. Otherwise the note is the team's only where the folder, wherever it is now, still is; where it is not,
or is gone, the note is its owner's in the Trash list and is given a private setting of its own as it is restored, in
the same transaction and queued for the control plane ahead of the move. So is any restored row the rules then held
would show to more people than before. The cost: such a note no longer follows its folder, and its owner opens it by
hand. A restore while a push is part way (its rules here, its set still to come) works on the rules held, not on a
rendering from the older set.

What is in the trash with no such record (trashed before the object kept them, or by the control plane) is treated the
same way unless it has a setting of its own: nothing says it was the team's. No date is kept, so a rollback changes
nothing. The cost: an ordinary team note trashed that way is its owner's until they open it again.
A folder below the recorded one, at or above the old name, that is open to more people than it does not speak for what
is in the trash either: that is its owner's too, even where the owner opened that same folder since.

Another row may have taken the old name meanwhile, and left it again. So a rule at that name counts only as far as it
shows the row to nobody its own setting does not or, where it has none, nobody the folder above does not
(`trashOwnName.js`); the rules kept after a restore are settled the same way.
Tests: `apps/mcp/test/trashKeepsAccess.test.mjs`, `trashOwnName.test.mjs`.

## The app trashes and restores through the object (2026-11-03)

For a workspace its object serves, the app sends trash and restore to the gateway (`POST /files/trash`,
`/files/restore`, `apps/mcp/src/live/fileOpsRoute.js`) instead of Convex's `files.trashEntry` /
`files.restoreTrashEntry`. The gateway judges the caller by the scope, groups and user id its session resolved and
nothing in the body; the object answers; Convex follows through the tree mirror, which also writes the person's audit
line (`record.audit`). Any other workspace answers `409 not_object`, and the app falls back to the Convex action, as
it does on a network failure. A refusal is never sent to Convex as well, and neither is `mirror_pending` (the trash
is in the object and lands in Convex on its own).

Trash does not wait for the mirror (decided by the owner, 2026-11-03, for the 0.1 s bar), though the contract above
lists it with the narrowings. Share links, websites, "shared with me" and the console's search resolve a path through
Convex's rows and read the body by key, so for up to the mirror's lag they may still serve a note the person just
trashed, only to people who could open it a moment earlier. Nobody gains access. Moves, which can change who sees a
note, still wait.

## Every object write tells the live tree (2026-11-04)

While the object serves a workspace's tree, the app's tree listens to the object's socket and to nothing else: the
Convex queries are off. A write the object makes itself (`ws.write.*`) therefore has to tell the socket's watchers
what it changed, as a row pushed in from Convex does (`serve.js`). Before this, only a push did, so a trash from the
web landed in the object and the note stayed drawn: "Move to trash" did nothing (reported by the owner,
2026-11-04). The notice is made in one place, `serveWrites.js` `runWriteOp`, after the transaction commits, from the
paths each queued change names (`pathsOfChange`: both ends of a move, folders stood up, a note adopted or written,
and the folders above any rows removed); new rules re-judge everything. A write op added later is covered without
being asked. Moving the notice into each op instead, or dropping it, is what `writesTellTree.test.mjs` fails on.

## New notes and missing paths in the object (2026-11-03)

The owner's bar, 2026-11-03: every read and every write answers in under 0.1 s in production, so nothing on a save's
path waits on Convex.

- **A new note's row is made in the object** (`ws.write.adopt`, `workspaceStore/writeOps.js`), with an `o_` id, and
  Convex takes it behind through the mirror's `adopt` op (`objectRowsMirror.adopt`, which keeps `nodes.objectId`).
  Only the plain case is taken: the note's own id key, a live parent folder, nothing live at the path or holding the
  note id. Everything else answers `DEFER` and the control plane adopts it as before.
- **A new note's bytes and row go in one call** (`ws.create`, `workspaceStore/createNote.js`, added 2026-11-03). The
  bytes are written with the same `absent` condition the put carries, and then the same `adopt` op runs in a
  transaction with its mirror entry. Before this, a create took three trips to the object, about 126 ms of a 195 ms
  save. A held key, an object not holding the notes, or any failure writes nothing there, and the gateway puts as
  before. A `DEFER` keeps the bytes and asks the control plane to adopt them, as after the gateway's own put. The
  bucket's backup copy is written after the response. `apps/mcp/test/createInObject.test.mjs` fails if the id layer
  skips that adoption, or if a held key is overwritten.
- **A new private note can leave its find and name checks to that call** (`checks: true`, 2026-11-03). The save
  skips its row lookup and its name-twin check, which cost about 25 to 38 ms side by side, and the object makes the
  checks before writing anything. This applies only when nothing the save does before its put needs those answers:
  a private connection, no etag, no link or images, outside `tex/`, and a note its folders already make private.
  The object declines, writing nothing, if there is a live row at the path, a file on its way, or a case-only twin
  at any depth. It also declines for a top-level name with no row. Because these checks are wider than the gateway's,
  a decline never stands as an answer: the save runs the long way from the start. A served note that is not adopted
  is discarded, and that is treated as a decline. The cost is one extra trip for an overwrite of an existing private
  note without an etag. `apps/mcp/test/checkedCreate.test.mjs` fails in these cases: a team connection leaves its
  checks, a decline is not rerun, a twin is compared case-sensitively, or an unadopted key is left behind.
- **A note meant to be private is adopted only where the object's rules already make it private.** The writer names
  the tier it wrote for (`tier` on the put, `tools/notes/write.js`). The narrowing it persisted first may not have
  reached the object yet, and without that check a member reading the object could see the note before its rule
  lands. A `team` note may be adopted under narrower rules, since its own `team` rule is written right after.
- **A lookup miss is answered by the object** (`absent: true`, `workspaceStore/lookupMiss.js`) when nothing live is
  at the path and nothing reroutes it: no built-in folder's default name standing for another folder, and no Tex folder
  or group chat home, whose new notes are kept in Tex's store under a key only the control plane names. A row the
  reader may not see is never "absent".
- **Known gap:** if Convex makes a row at the same path before the object's adoption reaches it, the mirror answers
  `taken` and drops the change. Both rows then live in the object until the owner of the clash is settled by hand.
  This needs a row made in Convex, not yet pushed, within the same second.

Reversing the tier check fails `writeOps.test.mjs` "a private tier where the held rules make the path team is DEFER". Reversing
the folder-job or Tex check fails `lookupMiss.test.mjs`.

### A new note's tier, before its row (2026-11-03)

A note saved private is given its tier before its bytes are put, so its row does not exist yet when the tier is
asked for. For an object-home workspace the object now keeps that ask itself, as the control plane's
`setPendingAccess` does: `ws.write.access` on a path with no row records a pending base in the access set, mints a
version, and re-renders the rules, so the path is closed to members before the note exists. The change goes to the
mirror as `accessPending` (`objectAccessMirror.pending`), ahead of the adoption that follows it. `ws.write.adopt` then
finds the path private in the rules it holds and takes the note in the object instead of deferring it to the
control plane, and in the same transaction the pending entry becomes the note's own access record
(`accessRows.js` `takePending`). The version does not move on adoption, because the rules already said so. Only a
base can wait: a list change at a path with no row is `NO_ROW`, and the control plane answers it `NOT_FOUND` as
before. A team entry is kept but not rendered, so the path inherits. That is the narrower answer under a private
folder, as `withPendingPrivate` has it. Reversing this costs a new private note one control-plane round trip for its
tier and another for its adoption; `apps/mcp/test/accessPending.test.mjs` fails if it is reversed.

### A member's grants taken out in the object (2026-11-03)

`ws.write.dropGrantee` (`accessDrop.js`) takes one account's own `user` grants out of every row of an object-home
workspace in one minted version, with the rules re-rendered once. An owner may do it, and so may the account itself
when it leaves. It mirrors to `objectAccessMirror.dropGrantee`, which calls the same `removeUserGrantsIn` the control
plane uses, so the audit row is the same. There is no cap: a grant left behind would reach an outsider. Email grants
stay, as in `removeUserGrants.ts`. `apps/mcp/test/accessDrop.test.mjs` fails if a held grant survives the drop.

### A move's narrowing in the object (2026-11-03)

`ws.write.narrowMoves` (`accessMove.js`) does what `narrowRowsForMoves` does in the control plane, but in the object.
Both ask `moveOutcome` (`apps/mcp/src/privacy/landing.js`), so they answer alike. A row that takes its folder's access
takes the new folder's, whoever is on its list: the person moving it was told first (below). Two cases differ
(Product, 2026-12-24):

- **Into a folder open to the whole team, from a narrower one.** An owner's row is pinned to `private` on its own
  record, before the move, so the move carries it. Anybody else's move there is refused (`MOVE_NOT_ALLOWED`), because
  the pin would take the row from its own mover.
- **By an editor who may only view the row's folder,** where the new folder's list has somebody the old one's hasn't:
  refused (`MOVE_VIEW_ONLY`). Lists are compared by the people on them, and one that can't be read counts as new.

A refusal writes nothing, covers archives, and comes after "not found" for a name the caller can't see. A batch is
judged move by move. Each move uses the rules left by the moves before it, so the whole batch
gets one minted version and one `narrowBases` mirror change. A tree op that moves rows calls `narrowForMoves` inside
its own transaction and hands both changes to the mirror in order as `changes` (`serveWrites.js`).
`apps/mcp/test/accessMove.test.mjs` fails if a widening move is left unpinned, and `moveIntoLists.test.mjs` there and
`apps/convex/__tests__/sharedFoldersMove.test.ts` hold both sides to one table.

### Who a move will let in, asked first (2026-12-24)

Seyi: "we should just make sure people are aware". Before a copy, a move, a duplicate or an archive that lets somebody
new open something, the app asks who, and shows it with Cancel; an AI client's person is asked in the chat
([agent egress](../privacy-and-sharing/agent-egress.md)). The object compares the settings (`ws.share.opening`,
`apps/mcp/src/privacy/opening.js`), or the control plane does over its own rows, and `lib/nodes/opening.ts` there turns
them into people. Only an owner is sent names. What will be refused is said instead of asked. Without an answer the app
asks anyway, naming nobody; the checks above still hold when the change is sent, a queued one included. The words are
in `packages/shared/src/openingWords.cjs`. `apps/convex/__tests__/sharedFoldersOpening.test.ts` asks both sides every
case and fails where they differ.

## Moves and renames in the object (2026-11-03)

`ws.write.move` (`apps/mcp/src/workspaceStore/moveWrites.js`) moves or renames a note or folder in one object
transaction: `treeOps.move` decides every refusal first without writing (`check`), then the access narrowing the move
needs (`accessMove.js` `narrowForMoves`) is written, then the rows move, and the mirror gets the narrowing before the
tree change. The app's file list, editor title and drags send every move and rename there through `POST /files/move` when the object serves the
workspace. A rename that also rewrites the note's first heading asks for it with `followHeading`, which the gateway
does after the object's move ([one-name](../app-and-console/one-name.md), 2026-12-30). The route then keeps the
records an AI client's move keeps: the open editor told, the change recorded, forwarding and icons (`moveFollow.js`).

The object takes only the plain case and answers `DEFER` for the rest, which the app sends to `files.moveEntry`: a
folder with a job or holding one, one of the folders a job keeps by name (the Inbox's, Tex's and the data folder's own,
`isInboxPart`, `isTexPart`, `isDataPart`), a folder moved to the top level (its name can give it a job), a destination
twinned by case, and any workspace whose access set the object may not yet decide by. Moving those here would skip the
control plane's refusals for them. Any other folder directly inside a job's folder (`projects/launch`, `bots/<owner>`)
is taken in the object (2026-11-29): deferring every one sent each to the control plane at about 7 s, and the bot
folders regrouped under `bots/<owner>/` took `move_folder`'s p50 from 178 ms to 6.8 s. Deferring them again fails
`moveWrites.test.mjs` ("a plain folder directly inside a job's folder is made in the object"). Like access writes,
a move does not wait for the mirror (`WAIT_FOR_MIRROR`). `trash: true` is accepted only into `.context/old-copies/`, for
hiding old copies. Removing the check-first order would let a refused move keep its narrowing; the test is
`moveWrites.test.mjs` ("a move that would narrow to a taken name").

AI clients' `move_note` and `move_folder` take the same path (`apps/mcp/src/tools/moves/objectMove.js`, called first by
`queuedFolder.js`). The object judges the caller by this request's session (`store.objectReading`: its scope, groups,
user id, and whether it may write), never by the tool call, and a caller that names its own scope (a system sweep) goes
to the control plane. `DEFER`, `UNKEYED`, an unreachable object or an unknown answer fall back to
`/gateway/moves/start` unchanged; nothing moved in any of them. What the control plane's row move did beside the rows is
done in the gateway: open editors are told, the change is recorded, and the forwarding ledger and folder icons follow
behind the answer; links follow when the mirror takes the move, which queues the rewrite for a note and for a folder of any
size (until 2026-12-24 only a folder past `ROW_MOVE_MAX` rows queued it, and every other link kept the old name;
SUPA-346). Up to `ROW_MOVE_MAX` rows, only the links *to* the files follow (`inbound`, `paths-on-read.md`). The tests are `apps/mcp/test/objectMove.test.mjs` and `objectRowsMirrorTree.test.ts`. A
keyed `move_notes` batch takes it too, note by note (2026-11-09, `queuedFolder.js` `objectBatchMove`): sent to the
control plane, its versions (the object's rows') never matched Convex's (the bucket's) and every batch was refused as
changed. A batch whose first note defers goes to the control plane whole; one stopped part-way names what landed
(`keyedNoteMove.test.mjs`).

A move into Archive, `archive_note` included, is taken in the object too (2026-11-03): the tree mirror marks the
Archive twins of the built-in folders on its way (`markArchiveTwins` in `lib/nodes/mirrorTree.ts`), as a row move into
Archive does, and a trash marks nothing. Carrying a built-in folder's twin after it is still the control plane's: a
folder with a job defers. Before this, an archive asked of the control plane took about 10 s in production and the
gateway gave up at the 8-second lookup timeout, so every one answered "could not start the move right now" though it
had moved. A move asked of the control plane now waits `CONTROL_PLANE_MOVE_TIMEOUT_MS` (30 s), and one it gives up on
is told as one that may still finish. Removing the mark fails `objectRowsMirrorTree.test.ts` ("a move into Archive").

`archive_note` asks the object before it reads anything else (`tools/moves/archive.js`): not the note's text, its
editing history or the tree's names. Since 2026-11-04 it is one trip: the gateway sends `archive: {root, roots}` (the
rules' archive) in place of a destination, and the object finds the folder doing the Archive's job as the caller sees
it, refuses a note already under it or under a rules root (`ARCHIVED`) or with no archive at all (`NO_ARCHIVE`), and
names the first free numbered destination itself (`moveWrites.js` `archiveTo`), so no `jobs` ask goes first (about
25 ms). An absent or hidden note is `NOT_FOUND` before anything about the archive. A `DEFER` falls through to the
control plane without asking the object a second time. With those reads, an archive in the object still took
2.45 s in production (2026-11-03). A folder move the control plane times out on is told as one that may still finish,
never "Nothing was changed", and is not moved the old way on top: 93 notes took 9.2 s and all moved while the answer
said nothing had (`keyedNoteMove.test.mjs`, "a keyed folder move the gateway gave up on").

The app's archive goes there too (2026-12-30): `POST /files/move` with `{from, archive: true}`. It was the control
plane's, whose stopped copy of the tree refused every note made since ("That file does not exist."). The app asks for
`merge: true`, so a folder whose place in Archive is already a folder joins the one there, a taken note numbered, as
`archivePath` does: one transaction, at most `MERGE_MOVES` moves, and a bigger one defers. A folder holding one the caller cannot see goes
whole and numbered instead, since a merge names each folder it moves. Whatever moves it took, Activity and the audit
trail say one archive (`details.archived`, `audit.archived`; `moveManyWrites.test.mjs`, `fileOpsArchive.test.mjs`).

The app asks the gateway for every move, archive, trash and restore, whether or not its live tree's socket is open: that
socket is only the workspace on screen's, and only once it has opened, so a change queued offline went to the control
plane and was refused for a new note. `409 not_object` sends it to Convex. Where nobody could ask the object, Convex's
"not there" is not believed and the change stays queued (`entryMoves.ts`, `offlineUpkeepMoves.test.ts`). A queued change
carries the version the app read, which for a note with editing history is not its row's; the route exchanges it
(`moveFollow.js` `rowVersion`) and answers the same version back, which the next queued change is sent against. It is
never read again after the move: that could hold somebody else's words the app has not seen, and its next save would
write over them.

Every screen does the same (2026-12-30): a project's tasks, the org chart's Publish and the admin AI notes move and
delete through `useEntryMoves`, and a picture a note names is read through `useReadNoteImage` (`POST
/files/attachment`), each with Convex second. Copy and Duplicate
no longer wait for the live tree's socket either. A picture's gateway read is given 20 seconds, bytes included. `newNoteActions.test.ts` fails on a screen that uses one of those Convex
actions bare. Still only Convex's, and so still blind to a note made since its copy stopped: submitting and changing a
form, a picture from a web address, a sound uploaded to a scene, removing a note's lock, a folder's or group's access, and what the object defers.

A move answers only once its writes are durable (decided by the owner, 2026-11-04). The object's wait for that,
about 45 ms in production (`inside:move_commit`), is the floor of every move and archive, and answering before it
(`allowUnconfirmed`, or a reply before `storage.sync()`) would confirm a move a crash could still lose. Moves get faster
by cutting the trip to the object instead. Every write the object makes for a move, the mirror's flush alarm included,
lands before that one wait (`serveWrites.js`), so the output gate never holds the answer for a second flush that
`commit` does not see (`moveWrites.test.mjs`, "a move sets its flush alarm before waiting for durable writes").

## A list of moves in one transaction (Dev, 2026-12-13, SUPA-220)

`ws.write.moveMany` (`apps/mcp/src/workspaceStore/moveManyWrites.js`) makes up to 100 moves and archives in one object
transaction, all or nothing: each item is exactly `ws.write.move`, judged by the same caller, in order. An item the
object refuses, or leaves to the control plane (`DEFER`), rolls every earlier item back and answers that item's code
with its `index`; the gateway words the refusal ("nothing was moved") or, for `DEFER`, sends the list the old way, one
move at a time. Dev picked all or nothing over partial moves so a refused item never leaves a half-moved tree for the
caller to work out. The gateway (`startObjectMoveBatch`, `tools/moves/objectMove.js`) does the bookkeeping beside the
rows once for the list: one activity record, one editor announce, one forwarding write. Before it, thirty folders cost
thirty trips and thirty records, about a second each. A simplification that loops `ws.write.move` per item loses both
the rollback and the speed; `apps/mcp/test/moveManyWrites.test.mjs` fails on it.

## Copies in the object (2026-11-03)

The app's Copy and Duplicate of one Markdown note go to the gateway (`POST /files/copy`, `/files/duplicate`,
`apps/mcp/src/live/fileCopy.js`) when the object serves the workspace. The gateway reads the note's current text (its
shared-editing document where it has one, as `copyPath` reads it), lets the apps change it
([a copied project gets its own ID](../app-and-console/project-ids.md)), puts it at the new name with `onlyIf: absent`, and
the object adopts it as a new note (`ws.write.adopt`); the bucket's backup copy and Convex's row follow behind. The
copy is not one object transaction: the text goes to the object's body store and the row to its rows, which is the
same order every new note's save takes.

What travels is `copyPrivacy`'s inherited case: a note private only because of its folder gets an exact private rule
before its text lands in a team folder; otherwise the copy takes its new folder's tier. Anything else is left to the
control plane (`defer`, which the app sends to `files.copyEntry` / `files.duplicateEntry`): a folder, a file that is
not a note, a source or destination with its own rule, a source seen through a group or a person, or a chat's sealed
home. The caller is judged by the session, source first, so a source they cannot see is `not_found` whatever the
destination holds. Duplicate tries the control plane's "… copy", "… copy 2" names in order against every live name,
seen or not, and leaves the choice to the control plane after 20. The tests are `apps/mcp/test/fileCopy.test.mjs`.

## People added by name in the object (2026-11-04)

Adding people to one row's list (`addRowPeople`, `set_visibility`'s `people`) is written in the workspace object
first when it serves the workspace (`objectFirstAddGrantees`, `apps/mcp/src/store/objectAccess.js`): `ws.write.access`
with `mode: "add"`, an email as an `email` grantee and a `@name` from the object's own cache of resolved handles
(`ws_handles`, `apps/mcp/src/workspaceStore/handleCache.js`). A name the object has not been told answers `RESOLVE`
with nothing written; the gateway asks the control plane once (`/gateway/privacy` `resolveHandles`, read only, owner
only, `apps/convex/functions/gatewayHandles.ts`) and sends the answer back with the same write, which keeps it. A name
nobody holds is `GRANTEE_NOT_FOUND`, as before. Owner only, as the control plane's list is; anything the object cannot
decide alone goes to the control plane's `addGrantees` (decided by the owner, 2026-11-04: names cached in the gateway
so a repeat add skips Convex).

Why a cache is safe: a username or group name is released only when its account or group is deleted, so a stale
entry points at someone who no longer exists and grants nobody. Entries are kept an hour (`HANDLE_TTL_MS`), so a name
re-claimed by someone new is resolved afresh within it, and a group resolves only within its own workspace. The
tests are `accessHandles.test.mjs`, `objectAddGrantees.test.mjs` and `apps/convex/__tests__/gatewayHandles.test.ts`.

## Stopping the copy (`files.tree-copy-stopped`, 2026-12-09)

Step 5 of the off-Convex plan: Convex stops copying a workspace's tree and access rows from its object, and keeps
the tables. Behind `files.tree-copy-stopped` (off), checked in every mirror op (`objectRowsMirror` and
`objectAccessMirror`, `functions/lib/nodes/treeCopyStop.ts`), which then answers `{ applied: false, reason: "stopped" }`
and the gateway drops the change as it drops any refused one. The copy stops only for a workspace whose **every**
member has the flag (at most 25 members), because a member without it may still be judged from Convex's rows; a
workspace with no members keeps its copy. The audit lines the records carry (tree moves, visibility, a grantee's
take-away) are still written: the audit trail stays in the control plane. Turning the flag off resumes the writes but
does not replay what was skipped. It goes on for staff only once trash, Shared with me, share cards, granted notes and
visibility are all on for staff (Steve Jobs, 2026-12-05), and for everyone only once the server readers of `nodes`
and `nodeAccess` are moved. The test is `apps/convex/__tests__/treeCopyStop.test.ts`.

Once the copy has stopped for a workspace on its object, the barrier's fallbacks to it (`nodesListing.listServed`,
`nodes.served`, asked only when the object cannot answer) answer not served instead of listing it, because it is
then the stale side (`copyStale`, 2026-12-18, SUPA-93). With the flag off they read the copy as before. The test is
`apps/convex/__tests__/nodes/nodesListing.test.ts`.

The crons that decide from the copy start nothing for such a workspace either (`copyStale`, 2026-12-21, SUPA-93):
the Archive tidy (`archiveTidy.catchUp`), the old-copies pass (`oldCopies.catchUp`), the missing-layout heal
(`layoutHeal.relayMissingLayouts`) and the trash's daily erase (`trash.emptyDue`). Each would otherwise move, lay out
or erase on rows the object has since changed: a note restored in the object can still look trashed in the copy. The
id-copy cron (`noteIds.keepCurrent`) already skips a workspace on its object. With the flag off all four run as
before. The tests are in `relayMissingLayouts.test.ts`, `trash/emptying.test.ts`, `oldCopies/oldCopies.test.ts` and
`nodes/archiveMirror.test.ts`.

The trash is still emptied after 30 days for such a workspace, on the object's word (2026-12-21, SUPA-93). The daily
pass hands the workspace on whatever the copy says, and the erase asks the object which stamp folder is due
(`ws.trash.due`, read from its own rows, a folder name and nothing in it). The erasure record takes no bytes keys from
the copy: a note restored out of a trashed folder in the object is still under that folder in the copy, and its bytes
would go with the rest. Only the object's erase pages name keys. `trashObject.settle` no longer reads the copy to
decide an erase finished, so a run that dies between the object's erase and its record leaves those bytes in the
bucket (a leak, never a loss). The owner's delete of old copies (`oldCopiesObject`) uses the same record, and the
same rule. An object that is behind on a change, does not serve the ask, or answers with anything but a stamp folder
erases nothing that pass. The tests are in `trash/objectEmptying.test.ts` and `apps/mcp/test/trashListRoute.test.mjs`.

A path written under a built-in folder's default name (`inbox/...`) is carried to the folder doing that job on the
object's word for such a workspace (2026-12-21, SUPA-93). The barrier's job lens (`lib/filesFns/jobLens.ts`) asked
Convex's copy (`jobPaths.carry`, `canonicalJobPath`); once the copy has stopped that query carries nothing and says
so, and the lens asks the object for its unfiltered folder jobs (`ws.facts.rows`, ask `jobs`: the same `folderJobs`
over its own folder rows, through `jobPath`). An object that cannot answer refuses the operation as a retryable
`CONFLICT`: the copy could name a folder renamed since, and an uncarried write is the twin the guard refuses. With the
flag off the lens reads the copy as before. The tests are `apps/convex/__tests__/jobLensObject.test.ts` and
`apps/mcp/test/objectFacts.test.mjs`.
