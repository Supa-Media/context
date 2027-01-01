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
  the control plane's narrower door), a note that is not collaborative Markdown, a member saving through an edit grant,
  a folder whose access is a group. Each is named by a reason in the gateway's log, so the next part can move it.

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
workspace's notes are in its object. Everything else still answers 409 `not_object` and goes to `files.writeNote` as
before, so the control plane's save stays for what the route hands back (until 2027-01-01, below). Rollback is a revert.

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

## The gateway settles every save (2027-01-01)

Dev2, 2026-12-30: take out of Convex what isn't sign-in, and keep no fallback to it. So `POST /files/write` no longer hands
any save back. It saves what it used to answer `not_object` for, by the control plane's rules (`apps/mcp/src/live/storedNoteWrite.js`):

- **a passphrase-locked note**: the device seals it, so the gateway receives ciphertext. Over a locked note it lands only as
  another envelope for the same recipients (`encryption/replace.js`). Plain words land only with `unlock: true`, which the app
  sends from "Remove encryption" and nothing else. Locking a note seals its editing history with it;
- **any other text file**, and a note with no editing history: never merged, saved only over the version it was typed against;
- **a form**: its answers file is made by the gateway on its author's save;
- **Tex's folder, a group's folder and a name that twins another**: saved, or refused in words.

Each refusal has a code and words, so the app shows them rather than asking anybody else. A 503 means nothing was decided and
the app sends the save again. `not_object` is now only for a workspace whose notes are not in its object: the device keeps the words.

A document's saved versions are listed and deleted by the version a read gives (`store/workspaceRouting.js`). The list came from the
bucket, whose versions differ where its copies are sealed, so locking a note there was refused. A backup is written behind the answer, so it can land after a later save, lock or
deletion: each one looks at the object once it has landed, and puts the bucket right if the key has changed or gone.

Somebody named to edit a note or a folder changes the words there. They make no new file, save no form and take no lock off.

The app may name a built-in folder by its default name, or by the one it had before a rename (an older meeting's `inbox/…`, a note
made offline). A new note under it lands in the folder doing that job (`jobPath`, `live/jobHome.js`), and a later save or open at the
name asked for finds it there, as the control plane carried them. Each is judged, made and answered at the path it lands on. An object
that doesn't say which folder that is gets no note made on a guess.

`storedNoteWrite.test.mjs` fails if an ordinary save takes a lock off, if another person's envelope replaces a note, if the words
stay in the history or the backup after a lock, or if somebody outside a group saves into its folder.

## The app asks nothing else (2027-01-01)

The app no longer calls `files.writeNote` or `files.removeNoteEncryption` (`useWriteNote.ts`, `gatewayNoteWrite.ts`): every save,
taking a lock off included, goes to `POST /files/write`, and what the gateway answers is the answer. What the offline outbox does with each:

- **sent again**: no connection, a 5xx, a deploy in progress, a sign-in between tokens, this hour's grants or this minute's saves used up,
  and a workspace whose notes are not in its object. Nothing was written, or a second send of it is settled by its version;
- **parked for the person, words kept**: a conflict, and every refusal with a code.

A refusal that turns on the person's access is asked once more with a fresh grant first. A save's workspace is looked up by its id
(`listMyWorkspaces` with `workspaceId`), because the whole list stops at a hundred. The control plane's save went
the same day (below).

`gatewayNoteWrite.test.ts` fails if a save that may not have landed is parked or a refusal is retried, `appSavePathsThroughGateway.test.ts` if
anything in the app asks the control plane to save, and `accountConnection.test.ts` if words typed by one person are sent with another's grant.

## The control plane has no save (2027-01-01)

`files.writeNote`, `files.removeNoteEncryption`, the member's edit path behind them (`memberWrite.ts`, `governingRow.ts`) and the
write operation's cell, link and lock-removal fields are deleted. The write operation itself stays for what Convex still writes
on its own: a published page, a plugin's file, and the save of somebody outside the workspace with an edit grant
(`shares.writeGrantedNote`).

An app build from before the app's half asks the gateway first. What it would then have taken to Convex meets a function that is not
there: its outbox keeps the words, tries again, and parks them for the person after its usual tries. Nothing typed is lost. A text file
that is neither a note nor a sheet, and "Remove encryption", need the newer build.

Preview and staging seeds save as the app does (`scripts/gateway-read-note.mjs` `gatewayNoteWriter`). Its test fails if a refusal is sent
again, or if a try that landed unanswered is reported as a conflict. `check-convex-scope.mjs` fails if either function comes back.
