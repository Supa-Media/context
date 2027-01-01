# Tree writes go to the workspace object first (2026-11-02)

Decided by the owner, 2026-11-02, choosing "Yes, all tree writes" on "Move saves to write straight to the workspace
object?". Asked "why the heck would we move reads but not writes?" after a save was measured at about 4 to 5 seconds,
most of it control-plane round trips: setting a row's access (median 2.1 s, mostly waiting for the object to catch
up) and recording the note's id (0.9 s), against 1.1 s to write the text itself (production `mcp_entry`, 2026-11-02,
read with the `MCP entry timings` workflow).

## What changes

At first the object was a copy that Convex kept up to date: Convex took every write, and an outbox pushed it across
afterwards ([gone since 2027-01-01](./workspace-object-rows.md)). That copy step is where a save's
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
itself, before anything is judged by them. Every push that carried rules (the push went on 2027-01-01) also carried the
**access set** they were rendered from, read beside them (`nodesPrivacy.accessSet`,
since 2027-01-01 only the empty set a new object opens with, `lib/nodes/firstAccess.ts`): each row that carries a setting, keyed by its token id (`@#<id>`) and kind, with its base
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

## The route behind the object (`/gateway/rows/mirror`)

It began as a mirror that wrote every change into Convex's rows. Since 2026-12-31 it writes no row: see "Convex keeps
no copy" below for what is still sent and why.

## File operations in the object (2026-11-03)

`apps/mcp/src/workspaceStore/treeOps.js` holds create folder, move and rename, trash, restore and delete over the
object's rows, each one synchronous run of SQL so the object commits it whole. A folder move rewrites every path
under it in that one transaction: nothing is chunked, because a workspace's rows fit in its object. A note outside the
trash is never deleted in one step; it goes to the trash. Each answer names the rows
it wrote and the ids it removed with their clocks, for the outbox. Rows the object makes take ids `o_` and 32 hex
characters. Whether the caller may see what it moves is the caller's `judge`, built from the rules it holds. Tests:
`apps/mcp/test/treeOpsMove.test.mjs`, `apps/mcp/test/treeOpsTrash.test.mjs`.

## Rows the object makes keep the object's id (2026-11-03)

A row the object makes (a folder a move stands up, a new note) has the object's id, `o_` and 32 hex characters. Rows
Convex took behind the object before the copy stopped keep that id as `nodes.objectId`, and a push still names such a
row by it (`lib/workspaceObjects/rows.ts` `objectIdOf`; `goneObjectIds` for one deleted outright). Without it the push
would bring the row back to the object as a second one at the same path. Tests:
`apps/convex/__tests__/objectRowIds.test.ts` (sabotage: naming the row by `_id` fails, dropping `goneObjectIds` fails).

## Access writes in the object (2026-11-03)

`ws.write.access` (`apps/mcp/src/workspaceStore/accessWrite.js`) decides a row's access in the object: its base
(`private` | `team` | `inherit`), its grantee list replaced or added to, or both, with `setAccessRow`'s refusals
(`CONFLICT` on a stale `expectedVersion`, `FORBIDDEN` for a list change by anyone but an owner, any change by a
`member`, or the sealed chat homes by any client but theirs, `NOT_FOUND` for `accounts` outside the pinned workspace
or at edit). It mints the access version (`max(now, held + 1)`), writes the row's record in `ws_access`, renders the
member and guest rules and keeps them as the rules reads are judged by, in one transaction with the mirror's entry.
It answers `NOT_READY` until the object's own rendering has been shown equal to Convex's at the version it holds
(the parity recorded on each push) and `NO_ROW` where no row of that kind stands. The gateway's tier changes go there
and nowhere else (`apps/mcp/src/store/objectAccess.js`, 2026-12-31): `NO_ROW` is "not found", and `NOT_READY` or an
object that does not answer refuses the change, to be tried again. They used to be written on Convex's rows instead,
which nothing reads, and were answered as done. Only handle resolution is asked of the control plane.

The object never takes rules or a set at or below a version it minted, so a push read before its own write landed
cannot undo it. The control plane is told of a change only for its audit line ("Convex keeps no copy").

**A narrowing answers at once** (`WAIT_FOR_MIRROR` false), for the owner's bar of 0.1 s for every read and write
(2026-11-03). Every read is judged by the object, which has the change. Tests: `apps/mcp/test/accessWrite.test.mjs`,
`apps/mcp/test/objectAccessWrite.test.mjs`.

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
  there. One made while the control plane keeps no copy counts only under rules without a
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
`apps/mcp/test/pushBehindObject.test.mjs`, `apps/mcp/test/apartRows.test.mjs`. The control plane has not answered the ask since the
copy stopped; it goes with the push.

## Trash and restore are object writes; the tree mirror (2026-11-03)

`ws.write.trash` and `ws.write.restore` (`apps/mcp/src/workspaceStore/treeWrites.js`) run `treeOps` in one object
transaction and answer with one `tree` change: the moved root, any folders stood up, and any rows retired. Convex
writes the audit line and nothing else for either (`objectRowsMirror.tree`). A restore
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

The app sends trash and restore to the gateway (`POST /files/trash`, `/files/restore`,
`apps/mcp/src/live/fileOpsRoute.js`). The gateway judges the caller by the scope, groups and user id its session
resolved and nothing in the body; the object answers; the person's audit line follows behind (`record.audit`). Convex's
own trash and restore were deleted on 2026-12-31: there is no second way, so a gateway that cannot be reached is an
error the app shows, or a change it keeps queued.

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
  Convex is not told of it.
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
version, and re-renders the rules, so the path is closed to members before the note exists. `ws.write.adopt` then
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
when it leaves. `objectAccessMirror.dropGrantee` writes the same audit row as the control plane's own removal. There is no cap: a grant left behind would reach an outsider. Email grants
stay, as in `removeUserGrants.ts`. `apps/mcp/test/accessDrop.test.mjs` fails if a held grant survives the drop.

### A move's narrowing in the object (2026-11-03)

`ws.write.narrowMoves` (`accessMove.js`) settles what a move does to who can see what it moves, by
`moveOutcome` (`apps/mcp/src/privacy/landing.js`). A row that takes its folder's access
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
`apps/mcp/test/accessMove.test.mjs` fails if a widening move is left unpinned;
`moveIntoLists.test.mjs` holds the table of moves between shared folders.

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

The object decides every move itself (2026-12-31, SUPA-93); before, it answered `DEFER` for the harder ones and the
control plane made them over its own rows, whose copy had stopped. What it refuses by name (`moveDecisions.js`): one of
the folders a job keeps by name (the Inbox's, Tex's and the data folder's own; `OWN_FOLDER`), and a name that differs
from a neighbour's only by case or takes a job another folder does (`TWIN`). Only what the caller can see is named or
counts. A built-in folder may be renamed and moved, and its twin in Archive follows in the same transaction
(`archiveTwinMoves.js`). A move does not wait for the mirror (`WAIT_FOR_MIRROR`). `trash: true` is accepted only into
`.context/old-copies/`. Removing the check-first order would let a refused move keep its narrowing; the test is
`moveWrites.test.mjs` ("a move that would narrow to a taken name").

AI clients' `move_note` and `move_folder` take the same path (`apps/mcp/src/tools/moves/objectMove.js`, called by
`keyedMoves.js`). The object judges the caller by this request's session (`store.objectReading`: its scope, groups,
user id, and whether it may write), never by the tool call. An object
that cannot be reached moves nothing, and the client is told to try again. What goes beside the rows is
done in the gateway: open editors are told, the change is recorded, and the forwarding ledger and folder icons follow
behind the answer; links follow when the mirror takes the move, which queues the rewrite for a note and for a folder of any
size (until 2026-12-24 only a folder past `ROW_MOVE_MAX` rows queued it, and every other link kept the old name;
SUPA-346). Up to `ROW_MOVE_MAX` rows, only the links *to* the files follow (`inbound`, `paths-on-read.md`). The tests are `apps/mcp/test/objectMove.test.mjs` and
`apps/convex/__tests__/objectMirror.test.ts`. A
`move_notes` batch is one transaction ("A list of moves", below).

`archive_note` asks the object before it reads anything else (`tools/moves/archive.js`): not the note's text, its
editing history or the tree's names. Since 2026-11-04 it is one trip: the gateway sends `archive: {root, roots}` (the
rules' archive) in place of a destination, and the object finds the folder doing the Archive's job as the caller sees
it, refuses a note already under it or under a rules root (`ARCHIVED`) or with no archive at all (`NO_ARCHIVE`), and
names the first free numbered destination itself (`moveWrites.js` `archiveTo`), so no `jobs` ask goes first (about
25 ms). An absent or hidden note is `NOT_FOUND` before anything about the archive.

The app's archive goes there too (2026-12-30): `POST /files/move` with `{from, archive: true}`. The app asks for
`merge: true`, so a folder whose place in Archive is already a folder joins the one there, a taken note numbered, as
`archivePath` does: one transaction, at most `MERGE_MOVES` moves; a bigger one goes whole and numbered. A folder holding one the caller cannot see goes
whole and numbered instead, since a merge names each folder it moves. Whatever moves it took, Activity and the audit
trail say one archive (`details.archived`, `audit.archived`; `moveManyWrites.test.mjs`, `fileOpsArchive.test.mjs`).

The app asks the gateway for every move, archive, trash and restore, whether or not its live tree's socket is open: that
socket is only the workspace on screen's, and only once it has opened, so a change queued offline went to the control
plane and was refused for a new note. Where nobody could ask the object, the change stays queued (`entryMoves.ts`, `offlineUpkeepMoves.test.ts`). A queued change
carries the version the app read, which for a note with editing history is not its row's; the route exchanges it
(`moveFollow.js` `rowVersion`) and answers the same version back, which the next queued change is sent against. It is
never read again after the move: that could hold somebody else's words the app has not seen, and its next save would
write over them.

Every screen does the same: a project's tasks, the org chart's Publish and the admin AI notes move and
delete through `useEntryMoves`, and a picture a note names is read through `useReadNoteImage` (`POST
/files/attachment`, with Convex second). Copy and Duplicate
no longer wait for the live tree's socket either. A picture's gateway read is given 20 seconds, bytes included. `newNoteActions.test.ts` fails on a screen that uses one of those Convex
actions bare. Still only Convex's, and so still blind to a note made since its copy stopped: submitting and changing a
form, a picture from a web address, a sound uploaded to a scene, removing a note's lock, and a folder's or group's access.

A move answers only once its writes are durable (decided by the owner, 2026-11-04). The object's wait for that,
about 45 ms in production (`inside:move_commit`), is the floor of every move and archive, and answering before it
(`allowUnconfirmed`, or a reply before `storage.sync()`) would confirm a move a crash could still lose. Moves get faster
by cutting the trip to the object instead. Every write the object makes for a move, the mirror's flush alarm included,
lands before that one wait (`serveWrites.js`), so the output gate never holds the answer for a second flush that
`commit` does not see (`moveWrites.test.mjs`, "a move sets its flush alarm before waiting for durable writes").

## A list of moves in one transaction (Dev, 2026-12-13, SUPA-220)

`ws.write.moveMany` (`apps/mcp/src/workspaceStore/moveManyWrites.js`) makes up to 100 moves and archives in one object
transaction, all or nothing: each item is exactly `ws.write.move`, judged by the same caller, in order. An item the
object refuses rolls every earlier item back and answers that item's code with its `index`; the gateway words the
refusal ("nothing was moved"). Dev picked all or nothing over partial moves so a refused item never leaves a half-moved tree for the
caller to work out. The gateway (`startObjectMoveBatch`, `tools/moves/objectMove.js`) does the bookkeeping beside the
rows once for the list: one activity record, one editor announce, one forwarding write. Before it, thirty folders cost
thirty trips and thirty records, about a second each. A simplification that loops `ws.write.move` per item loses both
the rollback and the speed; `apps/mcp/test/moveManyWrites.test.mjs` fails on it.

## Copies in the object (2026-11-03; folders and files too, 2026-12-31)

The app's Copy and Duplicate go to the gateway (`POST /files/copy`, `/files/duplicate`, `apps/mcp/src/live/fileCopy.js`),
for a note, any other file or a folder of up to 500. Convex has no copy any more and nothing is handed back to it. The
gateway reads each note's current text (its shared-editing document where it has one), lets the apps change it
([a copied project gets its own ID](../app-and-console/project-ids.md)), puts it at the new name with `onlyIf: absent`, and
the object adopts it as a new note (`ws.write.adopt`). Any other file is copied as its bytes. A copy is not one object
transaction: one that stops part way keeps what it made, because taking a copy back by name could remove a note somebody
else made there meanwhile.

Who may open each copy is decided for the whole copy before any of it is written (`apps/mcp/src/live/copyPlan.js`). A copy
follows its new folder. An owner's copy of a note not open to the team is made private in a folder that is; anybody
else's is refused, and nothing is copied. A note in a group chat's folder is copied only within it. A copy that stays
private is closed **before** its text lands, by a setting the object writes only where nothing is yet (`newOnly`), so a
copy never opens and then closes. Closing after the put, or taking `newOnly` away, fails `apps/mcp/test/fileCopy.test.mjs`
and `fileCopyFolder.test.mjs`.

The source is judged before the destination, so a source the caller cannot see is `not_found` whatever the destination
holds; what they cannot see under a copied folder is left out without being mentioned. Duplicate takes the first free
"… copy", "… copy 2" name against every live name, seen or not.

## People added by name in the object (2026-11-04)

Adding people to one row's list (`addRowPeople`, `set_visibility`'s `people`) is written in the workspace object
first when it serves the workspace (`objectFirstAddGrantees`, `apps/mcp/src/store/objectAccess.js`): `ws.write.access`
with `mode: "add"`, an email as an `email` grantee and a `@name` from the object's own cache of resolved handles
(`ws_handles`, `apps/mcp/src/workspaceStore/handleCache.js`). A name the object has not been told answers `RESOLVE`
with nothing written; the gateway asks the control plane once (`/gateway/privacy` `resolveHandles`, read only, owner
only, `apps/convex/functions/gatewayHandles.ts`) and sends the answer back with the same write, which keeps it. A name
nobody holds is `GRANTEE_NOT_FOUND`, as before. Owner only; what the object does not decide is refused, to be tried
again (names cached in the gateway so a repeat add skips Convex: decided by the owner, 2026-11-04).

Why a cache is safe: a username or group name is released only when its account or group is deleted, so a stale
entry points at someone who no longer exists and grants nobody. Entries are kept an hour (`HANDLE_TTL_MS`), so a name
re-claimed by someone new is resolved afresh within it, and a group resolves only within its own workspace. The
tests are `accessHandles.test.mjs`, `objectAddGrantees.test.mjs` and `apps/convex/__tests__/gatewayHandles.test.ts`.

## The app changes who can see something in the object (2026-12-31)

The app's visibility menus and share dialog go to `POST /files/visibility` (`apps/mcp/src/live/noteVisibilityRoute.js`),
for a note, any other file's list, and a folder, and `ws.write.sharing` (`workspaceStore/sharingWrite.js`) decides and
commits the change through `writeAccess`. They went to Convex until now, whose rows stopped on 2026-12-26: a file or
folder made since then has no row there, so sharing it, or changing who could see it, was refused as not found.

- **Nothing falls back.** A workspace its object does not answer for is `unavailable`, and nothing was changed.
- **The owner only, from the app only,** and the actor is the session's, never the body's.
- **A name the object can't place is asked for once** (`RESOLVE`), with nothing written. By account id, only a member or
  a person some list there already names is taken.
- **A list is written over the row the dialog read** (`expectedRow`). A change made meanwhile is `CONFLICT`, and the
  dialog reads the list again.
- **Convex is told for its audit line,** the activity line, the website's index and the search retier
  (`functions/objectAccessMirror.ts`). An address is audited as its SHA-256.

Two switches stay registered and on, `notes.app-visibility-in-objects` and `files.share-cards-in-objects`, though the
app no longer asks them: installed apps from before this still do, and without them would write to Convex.

What a simplification would cost: a fallback to Convex's functions would answer from rows five days old, or refuse
everything made since. Tests: `apps/mcp/test/sharingOp.test.mjs`, `noteVisibilityRoute.test.mjs`,
`apps/mobile/__tests__/objectNoteVisibility.test.ts` and `useShareGrants.test.ts`.

## Convex keeps no copy (2026-12-31)

Decided by the owner, 2026-12-30: take an axe to everything in Convex except sign-in, with no fallback to it kept. The
copy of an object-home workspace's tree and access rows had been stopped since 2026-12-26 behind
`files.tree-copy-stopped`, on for everyone but held back from a workspace of more than 25 members; the flag, its way back, and the code that wrote the copy are gone, and so is
`files.privacy-from-object`, which chose where a reader's rules come from. For a workspace on its object:

- **Nothing in Convex writes its rows from the object, and no reader answers from the ones left behind.** Every reader
  asks the object, or refuses (`copyStale`, `functions/lib/nodes/treeCopyStop.ts`: true for a workspace on its object,
  one that is gone, and one whose home cannot be read). An answer from the old rows would open what was closed since.
- **The control plane is still told what only it can act on** (`apps/mcp/src/workspaceStore/mirrorFlush.js`
  `keepsRecord`): a visibility change a person asked for and a removed account's grants, for their audit lines, and
  every move, for its audit line and what follows it. Every answer is `stopped`, because no row was written.
- **What follows a move** (`objectRowsMirror.tree`): the website's route index is marked changed, the folders the
  workspace's settings name follow (meetings, ingestion, Google), and the link queue is told, which also carries
  members' pins, opens and recents (`linkRepairs.ts` `followPlaces`): in the order of the moves, to where the last one
  ended, for whoever sees that name by the object's rules without a grant of their own. Convex's old grant rows name
  nobody there, or a member taken off a private note would be handed its new name. A trash is followed by none of them, so
  Restore finds them where they were.

What a simplification would cost: those follow-ups hung off the row writes, so stopping the copy on 2026-12-26 silently
stopped them too, and for five days a move left links that are paths, pins and folder settings behind. Sending moves
only when they carry an audit line brings that back. Path links from those days are followed at a workspace's next
move, from the object's own log of moves, which keeps seven days. Tests:
`apps/convex/__tests__/objectMirror.test.ts`, `apps/convex/__tests__/nodes/movedPlaces.test.ts`,
`apps/mcp/test/mirrorFlush.test.mjs`, `apps/convex/__tests__/nodes/nodesListing.test.ts`.

- **A reader left on Convex's rows is a bug, not a fallback.** The routine scan was one: it listed a workspace's routines
  from the object and then asked Convex's rows what was in them, so one made, moved or renamed after the copy stopped
  had no row and never ran. It asks the object for the files and their keys now (`lib/routines/sync.ts`,
  `objectFacts.ts` `objectFileKeys`; `apps/convex/__tests__/routinesTexObject.test.ts`).
- **A writer's own names are read with its mark open** (`objectTreeStore.ts` `writing`): a move that may narrow opens a
  mark first, and refusing the object as behind while that mark stood refused every such move made through the control
  plane. The writer judges each name by the rules its operation loaded.
- **Those rules are the object's too** (`storeAuthority.ts` `heldRules`). Every file operation the control plane runs
  used to judge by Convex's rows, so a note made private in the object since the copy stopped could be named to an
  editor. The object's rules are asked for as each operation opens, before its own mark; a change on its way there is
  waited for a few seconds, then the operation is refused, never judged by Convex's rows.

## A member's names come from the rows themselves (2026-12-31)

Naming a member on a private note or folder gives them a token for that row (`@#<row id>`, with `!edit` for edit). The
gateway put the tokens on a session from the control plane's rows, which stopped changing when workspaces moved to their
objects. A member named since then was told about the share and could not open it.

Now `ws.open` answers a member's names from the object's own rows (`rowNames.js` `held`), and the gateway adds them to the
session as the store opens (`store/heldNames.js`). Live trees do the same each time they judge a reader, so taking somebody
off closes the note without a reconnect.

- **Only what is surely known counts.** A grant to a user, to every member, to a group the member is in, or to an address
  known to be theirs. Nothing is given while the rules held might not be the rows' own (`decides`), and nothing the rules
  themselves leave out: in a chat's home only people named themselves, and every account only in the pinned workspace.
- **A group is known by its id.** Member rows carry `groupIds` beside the names, because a deleted group's name can be
  taken by a new group with other people. A row sent before that opens nothing by a group until it is sent again: run the
  `Access reach resend` workflow with `members`.
- **Only a session that reads as its person gets them.** A group chat's room, a sealed chat, a seat's run and a client that
  holds no names by policy (`holdsGrantedNames`) get none: the asker's private notes must not reach the group. The check is
  in the gateway because the object sees only a user id.
- **An address that belongs to a member is saved as the member**, so the grant is known without another lookup. The control
  plane says so to an owner only, and only for members, so it never tells whether a stranger has an account.
- **Being named decides who edits.** On a note held to named people, the app's saves and live typing ask for the `!edit`
  name, not the role: an editor named to view can't change it, and a member named to edit can (`privacy/noteEdit.js`). A save
  through Convex asks the same (`lib/fileOps/mayChange.ts`).
  Putting it in the trash asks the same, in the object. The app itself still offers an editor only to owners and editors.
- **The object's answer replaces the copied names.** A member's session drops any row name it brought once the object can
  say which it holds, so a change from edit to view, or being taken off, counts at once. An owner's are only added to.
  For a member row kept before `groupIds`, a name from a group called like one of theirs is neither given nor taken
  (`namesUnsure`). An address with no account known keeps nobody's name: a removal wins.
- **A move is no way round "can view".** A file that takes its access from a folder its mover may only view can't go to a
  folder they may edit (`MOVE_VIEW_ONLY`, `privacy/landing.js`). One with its own access keeps that wherever it goes.
- **A queued leave is left out of every member row.** Convex keeps a person's group row until the object has taken the
  leave. A row sent meanwhile would be newer than the leave's and win (`expected.ts` `leavingGroups`).
- **Live typing asks the workspace too** (2026-12-31). On something held to named people, who may receive each keystroke
  is the workspace's own answer (`ws.members.names`, `live/relayAuthorization.js`), so a person named since Dec 26 gets
  them and one taken off since doesn't. While the workspace can't say, they keep what they joined with, as every read does. Tex's run in a note
  reads another workspace by the same names as its person.
- **Convex works no name out** (2026-12-31). `grantedNamesFor` answers groups and handles alone. An action that reads or
  writes as a person asks the object (`lib/filesFns/fileAccess.ts`, `ws.members.names`), and one that can't be reached
  gives none, so the person is refused rather than let in. The one reader of the old rows left is a member's save
  through `files.writeNote` (`memberMayWrite`), which goes when the gateway takes those saves.
- **Known limit:** An address named before its person joined opens for them as a member once the list is saved again.

Tests: `apps/mcp/test/heldNames.test.mjs`, `namedNoteEdits.test.mjs`.
