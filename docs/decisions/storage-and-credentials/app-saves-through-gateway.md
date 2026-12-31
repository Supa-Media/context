# The app saves a note through the gateway, as an AI client does (2026-11-24)

On 2026-11-24 the owner asked for the app's own saves to stop going through the control plane: "if we could migrate off
and just use what the mcp uses that would be great", then "ask another thread to work on this migration behind a
flag". It follows the 2026-11-06 rule that nothing about a note falls back to Convex
([no-convex-for-notes](./no-convex-for-notes.md)): the control plane keeps accounts, sign-in and grants, and a note's
body should not pass through it even in transit.

## Where the app's note traffic went on 2026-11-24

Already through the gateway, each with the control plane as its fallback:

- opening a note: `POST /files/read` (`apps/mcp/src/live/noteReadRoute.js`, since 2026-11-11);
- live typing and the editor's whole-text replacement: `/collaboration` (`live/collaborationRoute.js`);
- trash, restore, move, rename, copy and duplicate: `POST /files/*` (`live/fileOpsRoute.js`);
- the search bar: `POST /app/search` (`http/appSearch.js`);
- the tree and the change signal: the object's tree socket and its head (`objectTree.ts`, `objectHeads.ts`);
- folder pages' and Lists' notes with their front matter: `POST /files/folder-notes` (`live/folderNotesRoute.js`,
  `offline/gatewayFolderNotes.ts`), added the same day after the owner timed the Areas page at "like 3 seconds" and
  asked to "just be able to talk directly to cloudflare"; Convex's `folderNotes` answers what it hands back,
  and answers when there is no grant to ask the gateway with. A person has 100 console grants an hour
  (`agentGrant.ts` `CONSOLE_MINT_LIMIT`); on 2026-12-23 they ran out, and every page opened after drew its folder as
  "0 active". A gateway that was asked and failed is still never asked again through Convex.

Still through Convex's `runFileOperation`:

- **whole-note saves**, `files.writeNote`: a new note, a save the live session did not carry, the offline outbox's
  drain (`useOfflineUpkeep.ts`, `queuedWrite.ts`), folder lists (`offline/useFolderLists.ts`), the browse pane's
  tasks (`useTaskHost.ts`), the admin AI notes (`admin/useAiNote.ts`), passphrase locks (`useNoteEncryption.ts`) and
  meeting notes (`meetings/convexGateway.ts`);
- **reads outside the editor**, `files.readNote` and `files.readNotes` (both gone since 2026-12-31): the everywhere bar, the note actions sheet,
  the map's peek and follow, folder lists, the admin AI notes, meetings, and the offline mirror's batch reads;
- **the mirror's listing and catch-up**, `files.syncManifest` and `nodesFeed.changes` (both gone since 2026-12-31);
- archive, new folder, visibility and group setters, pictures, plugins, the vault import and the activity list;
- **jobs the control plane runs itself**, about 75 files: websites (about 20), forms, shares and share cards, link
  previews and repairs, Google sync, routines, search upkeep, plugins, faces, emoji and exports.

## The order, and what this first part does

1. **The app's reads and saves, behind a flag, with the control plane as the fallback** (this part, saves first).
2. The app's remaining reads, the mirror's listing and catch-up.
3. The control plane's own jobs, last, each under a service identity of its own rather than a person's grant.

This part adds `POST /files/write` on the gateway (`apps/mcp/src/live/noteWriteRoute.js`) and sends the app's
whole-note saves there first (`apps/mobile/features/console/files/gatewayNoteWrite.ts`, `useWriteNote.ts`): the
editor's save, the offline outbox's drain, folder lists and the browse pane's tasks. The admin AI notes, passphrase
locks and meeting notes still call `files.writeNote` directly and move next. It is switched on per person by the feature flag
`files.app-saves-in-objects` ([feature-flags](../app-and-console/feature-flags.md)), checked by the app (read when a
save is made, at most once a minute, never subscribed to on render) and again by the gateway, and per workspace by where its notes live: only a workspace whose notes are in its object (`home:
object`, not behind) is served. Anything else answers 409 `not_object`, and the app makes the control plane's call as
before. So a workspace is served when its object holds its notes and its person has the flag: the flag is the
person's, as every flag is, and the workspace's home is the workspace's.

The app reaches the gateway with the console grant it already holds for opening notes and live typing
(`agent/consoleGrantCache.ts`): a short-lived token for the console's own client (`context_console`), minted by the
control plane for a signed-in person. Only that client may save here; an AI client saves with `write_note`.

## It keeps the control plane's save exactly

The offline outbox depends on what a save does with its version, and it must not change under it (`queuedWrite.ts`).
So the route keeps `fileOps.writeFile`'s rules, not `write_note`'s, which are for a model's call:

- a save over a note the editor reads live is the editor's whole-text replacement, merged from the exact version it
  was typed against (`replaceLiveText`, `onlyCurrent: false`), as `/collaboration` does, so an offline edit typed
  against an older version is merged and not parked;
- a save with no version is a create, and is a conflict if anything is there now; a save with a version over a note
  that is gone is a conflict with no current version; a conflict carries the note's current version, the one
  `files.writeNote` carried;
- a new note takes its folder's access; nothing is pinned on it, and a team reader may create only in a folder open
  to them;
- what it does not settle goes to the control plane unchanged: an encrypted note or an envelope (a passphrase lock is
  the control plane's narrower door), a note that is not collaborative Markdown, a folder whose access is a group. Each
  is named by a reason in the gateway's log, so the next part can move it. A member saving through an edit grant is
  judged by the object's own rows (`member-edit-grants-through-the-object.md`); for a member on an object home, a save
  the route does not serve is refused `INSUFFICIENT_ROLE` and never handed back (2026-12-31, below).

The answer is `files.writeNote`'s (`{kind: "written", path, etag, bytes, conflictCheck, forms}`), and a refusal is
the same error the app already reads (`CONFLICT` with `currentEtag`), so nothing past the call changes.

## Flags reach the gateway's session

Until this part the gateway's session never carried its person's flags: `sessionFromPayload` (`apps/mcp/src/session.js`)
built the session without them, so `flagOn` was always off there, and nothing noticed because nothing yet asked. It
carries them now; `noteWriteRoute.test.mjs` fails ("a save over a note…") if they are dropped again.

## What a simplification would cost

- Sending the app's save through `write_note` would make every offline edit against an older version a conflict
  (`write_note` merges only from the current version), and would pin a private rule on every note the owner made in a
  team folder. `apps/mcp/test/noteWriteRoute.test.mjs` fails on both ("an offline edit typed against an older
  version is merged…", "a new note takes its folder's access…").
- Taking the address's workspace on trust would let the outbox drain one workspace's edits into another. The body
  names the workspace and the gateway refuses a session for any other ("a save named for another workspace…"), and
  the app sends a save only to the workspace it names by slug (`gatewayNoteWrite.test.ts`).
- Letting any client save here would be a second `write_note` without its gates ("only the app's own client…").
- A note a team reader may not see answers exactly as a missing one ("a note held back is answered as a missing
  one…").

## Launched to everyone (2026-12-07)

`files.app-saves-in-objects` launched to everyone and was deleted, code kept (off-Convex launch, the date Steve Jobs
agreed, after the staff save-error read showed no new error class). Neither the app nor the gateway checks a flag:
the app sends a Markdown save to the gateway whenever it knows the workspace's slug, and the gateway serves it when the
workspace's notes are in its object. Everything the gateway hands back as 409 `not_object` still goes to
`files.writeNote` as before; a refusal or a failure does not (see below). Rollback is a revert.

## Sheets come too (2026-12-31)

Until now a sheet (`.csv`) the app saved still went through `files.writeNote`, while an agent's went through the gateway.
An app declares the sheets it uses and what their columns hold ([app-sheets](../app-and-console/app-sheets.md)), and that is
checked in one place only if every save passes it. So `POST /files/write` saves a sheet as well
(`apps/mcp/src/live/sheetWrite.js`).

The rules are the control plane's. A sheet is still never merged: a save lands only over the exact version it was typed against. Its
words are not judged unless an app declared it, so a ragged row or a value of another kind is kept as before. The text is handed to the workspace
object once it has landed, as an agent's save is. A locked sheet, one over 2,000,000 bytes, a group's folder, a twinned
name, text that reads as a mail memo's and storage without conditional writes are still handed back to the control
plane. One thing is stricter: a sheet under a position's folder now meets the same check a note there does. A sheet is
not put in the search copies, where nothing follows it when it is moved or made private.

`sheetWriteRoute.test.mjs` fails if a stale sheet lands, if a sheet's words are changed or refused, or if a save is not
handed over; `gatewayNoteWrite.test.ts` fails if the app stops asking the gateway first.

## A refusal is final: no fallback to the frozen copy (2026-12-31)

Convex's `nodes`, `nodeAccess` and `nodeAccessState` rows for a workspace on its object have been frozen since
2026-12-26 (`object-row-writes.md`, "Convex keeps no copy"); a save that falls back to `files.writeNote` is judged by a
stale copy, and a member's edit grant is read from it (`memberMayWrite`). So the app's save path asks the control plane
only for what is still genuinely its to decide:

- **409 `not_object`**, the gateway's one hand-back: a workspace whose notes are not in its object, a locked note's
  envelope or an encrypted note, a form, and the other cases the route logs (control-plane-owned save kinds).
- **A path the gateway does not save** (not Markdown or a sheet): the app has no gateway address to ask.
- The slug is resolved for the save's own workspace (`listMyWorkspaces` with `workspaceId`, an indexed membership
  lookup), never from the capped full workspace list (100 rows with no truncation signal): an account in more than 100
  workspaces still addresses the one it is saving in, and a lookup that fails is a failed save, not a fallback.

Everything else is final in `gatewayNoteWrite.ts`, except an unnamed 403: a 403 keeps its own code and words when the
gateway names one (`OWNER_ONLY`, `MAIL_READ_ONLY`, `POSITION_READ_ONLY`, `SEAT_READ_ONLY`); a 403 `insufficient_scope`
or bare `forbidden` (no named code) force-refreshes the console grant once and retries, so a member promoted to editor
saves without waiting out the cached read-only grant, and if still refused it is `NOT_AUTHENTICATED`, which the outbox
retries; a 400 is `PATH_INVALID` / `INVALID`; a 413 is `CONTENT_TOO_LARGE`; a 409 other than `not_object` (and the
`conflict` and `LINKED_REPEAT` answers handled earlier) is `FORBIDDEN`; a 401 answered twice is `NOT_AUTHENTICATED`;
404 and 405 are retried as transient failures. A grant that
cannot be minted is a failed save too: the hour's grants spent is transient `RATE_LIMITED` and a timeout a transient
network failure, both retried by the outbox; a definitive refusal keeps its code. A slug read that fails rejects and
caches nothing (`saveRouteReader`), instead of caching an empty list for a
minute and sending every save in it to the control plane. The offline outbox parks named refusals as `rejected` and
retries transient failures, never saving through the control plane.

**Server-side member edit-grant door.** A workspace on its object has no live Convex `nodes`/`nodeAccess` copy, so
`memberMayWrite` fails closed there (`lib/filesFns/memberWrite.ts`, `copyStale`): a member's direct
`files.writeNote` call or an old installed app build gets `INSUFFICIENT_ROLE`, never an authorization from rows frozen
since 2026-12-26. A workspace `member` also holds no gateway write scope (`clampScopes`, `member` is read-only), so the
gateway's `POST /files/write` has a member edit-grant door for workspaces on their object
(`member-edit-grants-through-the-object.md`): the object answers `ws.access.edit` from its own rows, a named `403
INSUFFICIENT_ROLE` is parked by the app as terminal (never a control-plane fallback), a `503 unavailable` when the
object cannot tell yet (open narrowing mark, no access set, unsettled parity) or could not serve a member save is
retried by the outbox (transient, for both whole-note and `onlyCurrent` saves, never `CONFLICT` or `STORAGE_UNSAFE`),
and for a member on an object home every save the route cannot serve is refused `INSUFFICIENT_ROLE`, never handed back
as `409 not_object`. A member's sheet save asks the object to re-check its grant and marks and open a short hold
(`ws.file.memberHold`) before the conditional write: an object-held sheet is written by `ws.file.memberPut` in the
same call, while a production bucket-held `files/<id>.csv` sheet is put by the gateway under that hold, with every
access, row, rule, member or mark change waiting for the hold to end (`memberHold.js`, `member-edit-grants-through-the-object.md`).
A non-object home keeps the `409 not_object` hand-back, where the control plane's own rows still move.

What a "simplification" would cost: putting the fallback back re-opens the stale-row authorization for member edit
grants and sends refusals through a second save door; caching an empty slug list on a read error sends a whole minute
of saves to Convex; addressing saves from `listMyWorkspaces` drops every workspace past the first 100 to Convex;
refreshing no more than once keeps a genuinely refused save from minting in a loop.
`apps/mobile/__tests__/gatewayNoteWrite.test.ts`, `appSavePathsThroughGateway.test.ts` and
`apps/convex/__tests__/files/memberEditWrite.test.ts` fail on each of these.
