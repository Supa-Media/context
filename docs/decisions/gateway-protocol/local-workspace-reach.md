# A workspace on a Mac is reached through that Mac, by its owner and by whoever it is shared with

SUPA-544, 2026-12-31. A workspace can be kept on its owner's Mac instead of in Context's cloud. Until now nothing but
that Mac could open it: the owner's phone, browser and AI apps were all told it had "no reachable storage" and that its
owner could "reconnect it from their dashboard", which was never true.

## What happens now

- **The Mac dials out, once per workspace it keeps**, with its own sign-in, and holds one socket to that workspace's
  object. The object is the meeting place and keeps who a place is open to. It has none of the live notes.
- **The owner's other devices** post the app's own small commands to `/device-workspace/own`; the gateway hands each to
  the Mac and passes the answer back. In the app this is another door of the same type the Mac app has (`LocalNotes`),
  so one file browser serves both. A member's app is the same door.
- **Connected AI apps** name the workspace (`context: "@name"`) and get `orient`, `search`, `fetch`, `write` and
  `manage` move and archive, in the usual shapes (`tools/localWorkspace.js`). Everything else says it isn't available
  there. Nothing is quietly skipped.

**Every copy of who may reach a workspace says it is on a Mac** (2026-12-31). A person whose access is decided in their
own object is signed in from the `reach` rows there, never from the control plane, and those rows first said nothing of
it: the owner's phone and AI apps were told "no reachable storage", and the Mac's own dial was refused. So `reach` and
the workspace object's record of itself carry `hosting: "local"`, and each switch sends both again
(`lib/accessHandOff/refreshCopies.ts`). A Mac that dials before its sign-in's rows have caught up is told to try again
(503), because after a refusal it rests five minutes. The workspace object is told without its members: writing
those again from the control plane could bring back somebody it had just removed. Held by `apps/mcp/test/usernameAliases.test.mjs`,
`apps/mcp/test/ownMac.test.mjs` and `apps/convex/__tests__/controlPlane/hostingMoves.test.ts`.

## Who is let in

**Two questions, answered in two places, on every request.** The cloud knows the people, so it says who somebody is and
which places are open to them. The Mac has the notes, so it holds its live tree to that. Neither is enough alone.

1. **The gateway** lets in a member on a connection of their own: the app, or an AI app they connected
   (`readerOf` in `http/ownMac.js`). A group chat, Tex, a bot, a seat run, a job on a computer and somebody let in only
   to what was shared with them by name are refused whatever their scopes.
2. **The workspace's object** turns that person into settings by id: `{id: [none | view | edit, audience]}`
   (`workspaceStore/macPeople.js`). After a move the members, groups, folder rules and lists are all still there, and
   notes kept their ids. No name or path is in it, closed places included.
3. **The Mac** finds the nearest setting from a note up through its folders and answers by it, in the transaction that
   reads the note (`engine/src/people.rs`). A list, a search, a count and an error all come from that one answer, so
   closed and absent read the same. A folder on the way to something open shows as a name and nothing more.
4. **The object asks its first question again when the answer comes back.** If the settings changed meanwhile the answer
   is dropped, so somebody removed during a request gets nothing.

**What the owner makes or moves on the Mac is closed to everybody else**, in a shared folder too, until the owner shares
it or shares that folder again. The Mac keeps where each row was let in (`placed`), and one that is anywhere else is the
owner's alone. Moving a note is therefore never a way to widen it, whoever moves it. What a member makes in a folder
they may edit is as open as that folder. A member's delete goes to the owner's trash, which they can't see. The app shows no Trash page for
it: that page lists the cloud's trash, so its owner opens the `trash` folder in the tree instead.

**The owner's own connection is not held to any of this**: the caller's role is `owner`, the connection holds
`context:private`, and the socket was dialled by that account. Another owner of the workspace is answered as the people
are, with the whole of it open to them.

- **One socket serves everybody.** The Mac dials with the id of the copy it holds. For a moved workspace it has to be the
  copy the control plane switched to; an older copy on another Mac is never asked.
- **Only the desktop app's own client may dial**, and its grant is asked about again before every command, so
  disconnecting the Mac in settings stops the next one.
- **Members are told it is on its owner's Mac**, awake or not, and never what that Mac is called. A stranger gets the
  refusal an invented name gets.

## Sharing it

The owner uses the ordinary Share dialog, folder settings and Settings, Privacy. The console finds the place on the Mac
and sends its id with the people; the object keeps that (`ws_mac_access`: id, base, people, version) and tells the Mac.
This is the one new thing kept, because a workspace born on a Mac has no rows to hang a setting on. **No name or path is
kept or sent**, only ids and, for a group, the group's name.

- It changes from the app alone. An AI app can't share a note on a Mac.
- While the notes are on a Mac they can be shared with people and groups already in the workspace. Links, email
  addresses and people outside it are not offered: the cloud would have to serve those.
- Going back to the cloud, these settings become the cloud's own before anybody can open anything there
  ([hosting-moves](../storage-and-credentials/hosting-moves.md)).

The older sockets, one for each reader, and the endpoint at `/mcp/device` are gone.

## What may be asked

`list`, `find`, `read`, `history`, `versions`, `query`, `create`, `save` and `move`, and how rows are drawn (`arrange`, `sort`,
`icon`, `looks`), checked before the Mac hears of them. There is
no `delete` and no `reindex`: the app's Delete is a move to `trash`. A command is at most 1 MB. Anybody but the owner has
`trash` as a command of its own, and no `history` or `versions`: old words may be from before a place was opened to them.
A picture or another file crosses in pieces of 512 KB (`file_read`, `file_piece`, `file_keep`), so a big one is many small
commands; keeping one needs write access, and the Mac checks its hash.

**Other people's files follow their notes.** A file in a folder opens for whoever its folder or its own setting lets in. A
picture inside a note has no setting: it opens for whoever may read a note that names it, as in the cloud. An editor's
bytes arrive in a folder of their own (`arrivals`), so nobody learns by a hash that this Mac holds a file, or gets one by
knowing its hash, and other bytes are never kept under a name in use (`engine/src/people.rs`,
`an_editor_keeps_files_where_they_may_edit_and_learns_nothing_of_others`).

**The order of rows, Sort settings and icons are kept on the Mac** (`engine/src/looks.rs`; Dev2, 2026-12-31, on moving a
folder), by id beside the tree, so they follow a row and change no note's version. Whoever may edit a folder may arrange
it; the top is its owners'. Orders are numbered afresh in every answer, so no gap says a closed row is there. When a row
was made and last written is kept too, because two of the sorts go by it; what arrived in a move has no times until it
is written there. An older app refuses these four, and the console says to update it. A move between the cloud and a
computer doesn't carry any of this yet. Held by `engine/src/looks/tests.rs`.

**Between the switch and the copy's place** this Mac answers 503, not `not_here`: the workspace is on its way to it, and a
console told "somewhere else" would go on using the relay.

A note's version is `<row id>-<version>`. A write opens the note by the id in its version, so it can't land on another
note that has taken the path since. A whole save over an existing note needs that version.

## When the Mac isn't there

- **Asleep is one code and one sentence**: `mac_asleep` (503) with the Mac's name, `MAC_ASLEEP` in the app, and in MCP
  "@name is on your Mac (its name), which is asleep or offline. Open the Mac to reach it." Members hear the same without
  the name. The Mac pings every 25
  seconds and is taken as asleep after 60 without one, so this costs no wait.
- **A Mac that stops answering is given 8 seconds, once.** Its socket is then closed, so the next call is told at once;
  the Mac dials again when it wakes.
- **A change with no answer is `mac_uncertain` (504), never "failed"**, because it may have landed. It is never sent
  twice. Trying again with the same version is safe: it conflicts if the first one landed.
- `orient` lists the workspace among the others without asking the Mac.

## What is kept

The Mac's name, under its owner's account, told to that owner alone. No text, name or path of a note is stored or logged,
and the activity log, search index, mail and usage figures of cloud workspaces have no part in this. The socket's
attachment holds ids, the grant's id and two times.

## Live updates

An open window reads the workspace again when it changes (Dev2, 2026-12-31: "are we opening up websockets for notes"; it
should "work the same local or cloud"). The object has none of the notes, so it can't push a listing. It pushes a signal.

- The app opens the socket it opens for any workspace (`/presence/tree`). For an owner of one on a Mac the object
  answers with a change signal alone (`apps/mcp/src/workspaceStore/macLive.js`): that a note's words changed, or the
  list of files. No name, path or id. The app then asks the Mac what is there (`fileBrowser/useMacLive.ts`).
- A change that went through the object is signalled when the Mac says it landed, or when no answer came. One made in
  the Mac's own window never passes here, so that window says so (`touched`). A Mac that connects is signalled too.
- **Members are not signalled.** That something changed is itself a fact, and only the Mac could say whether a member may
  see it. Their app looks every 20 seconds while it is on screen. An owner's looks every minute behind the signal, for
  a change made on the Mac outside the app.
- **Words not saved yet are never replaced.** An open note is read again only when nothing typed is waiting. Otherwise the
  save meets the newer version, as it always has.
- A note moved from somewhere else is found by its id, by an app that had it open.

Held by `apps/mcp/test/macLive.test.mjs` and `apps/mobile/__tests__/macLive.test.ts`.

## Typing together

Everybody in a note sees each other's cursors and words as they are typed, as in the cloud (Dev2, 2026-12-31: "I need to
see cursors, super important"). The editor, the room and the merging are the cloud's own; only where the note is differs.

- **The computer keeps the shared document**, as one record beside the note (`engine/src/together.rs`) that it never
  reads itself. `packages/collaboration/src/oneNote.js` runs the ordinary engine over it in memory: one read, one write
  that lands whole or not at all, and all of it again when somebody else's landed first. Words saved by something that
  types in no document (an AI app, a file put back) are taken in as an edit, so neither side is lost.
- **From elsewhere** the app uses the doors it uses for a cloud note, `/collaboration` and `/presence`
  (`apps/mcp/src/live/localTyping.js`). The computer says each time who may read and who may type, for every keystroke
  passed on too. Only the gateway may send it a record: one from an app is refused, or a person could write any history.
- **On the computer itself** the app runs the same engine against its own door (`device/together.ts`), so typing needs
  no connection. It tells the room what landed, by id.
- **The room knows the note by its id.** Words and cursors pass through its memory; no name, path or word is stored or
  logged. The older room, which keeps a log of the words typed, is refused for these notes.
- **A device keeps only what that computer doesn't have yet** (`collaboration/localNote.ts`), and drops it once sent.
- The kept version is replaced while the same people type on for five minutes, so a sentence is not fifty versions.
- An older app on the computer keeps no document, and its notes are saved whole as before.
- **A refusal to begin falls back to plain saves without a word on screen**, so the gateway logs `local_typing_refused`
  with the status alone. On 2026-12-31 the owner's own door (`engine/src/device.rs`) refused these two commands in every
  released app, and nothing said so: that list now names every command, so a new one does not build until it is settled.
- **A list begins no shared document**, so its early read marks a note without one (`unbegun`) and opening asks again.

Held by `apps/mcp/test/localTyping.test.mjs`, `packages/collaboration/test/oneNote.mjs`,
`engine/src/together/tests.rs`, `engine/src/device.rs` (the owner's door), `apps/mobile/__tests__/typingOnAComputer.test.ts`
and, in two real browsers, `apps/mcp/test/browser/localCursors.mjs`.

## Moving a note to or from the cloud

An AI app's `move_note` with `source_context` or `destination_context` goes between a computer and the cloud, or two
computers (`tools/moves/acrossComputer.js`; before, it was refused). The control plane's engine, which moves a note
between two cloud workspaces, can't reach a computer, so the gateway carries the note, by that engine's rules: only the
source's owner, on a connection that reads private notes, takes one out; the copy is a new note, never open to more
people than the original (a rule naming a group counts as private). What the owner makes on their own computer is private; what anybody else makes
there is as open as its folder, so a private note of theirs is refused there;
pictures and a form's answers stay behind, and the answer says so; links are not rewritten.

The copy is made first, over no existing name. The original then goes to its own workspace's trash, only at the version
that was copied. So nothing that fails loses a note: before the copy, nothing has moved; after it, the original stays
and the answer names both places. Trashing first, or trashing without the version, would lose what somebody saved in
between. An encrypted note and a drawing are refused. Nothing of a computer's is counted, logged or kept in the cloud
but the note it was given.

The app's own Move is the same move by the same call (`POST /files/move-across`, `http/moveAcrossRoute.js`; the SDK's
`moveNoteAcross`). It names the two workspaces by id, on a grant for the person's own workspace, as an agent's
is: nothing opens with a grant for a workspace on a computer, and one for a workspace they only edit reads no private
notes. Two computers are not offered yet. What was typed a moment ago is saved before the note leaves. Two in the cloud
are refused there and keep the control plane's engine. A name that is taken gets the next number. An answer that never
came is said as not known, never as a failure.

Tests: `apps/mcp/test/moveAcrossComputer.test.mjs`, `moveAcrossRoute.test.mjs`, `apps/mobile/__tests__/moveAcross.test.ts`.

## Answering a form whose answers you can't open

In the cloud anybody who may read a form answers it, though they can't open the note the answers are kept in, and every
fault in that note is one answer. The computer judges every write by what the person may edit, so here it was refused.
Now the gateway reads and saves that note for them with two commands of its own (`answers_read`, `answers_save`), which
no client's command is let in as, like those for typing together. What lets somebody through is the form itself, read on
the computer (`engine/src/people/answers.rs`): it is open to them and has a block that names that path, and the note
there is already marked as the answers of a form with that id, and stays so. Anything else is not found. So aiming
a form at somebody's private note reaches nothing. What the person may then do (their own answer, a vote) is the form
tools' to say, at the team tier, as in the cloud; an editor of the workspace who can't edit that note is no editor of it.

Anybody can write a form that names the same answers with other fields or its votes off, and its save would change what
others answered, unseen. So for somebody who can't open the file, a form that wouldn't leave those answers as they are
isn't collecting (`keepsAll`). After a field is added to a form, somebody who can edit the file answers first. The cloud
has no such check yet. Somebody who may make notes there can still hold a form up: a lookalike with one more field,
answered before anybody else, leaves a line the real form doesn't know. Nothing is lost or shown by it, and the next
answer from somebody who can edit the file puts it right.

A sheet of answers (`.csv`) carries no form's id, there or in the cloud
([answers-sheet](../forms/answers-sheet.md)). So the computer takes its first columns, `Id,By,At`, for the mark, and a
save has to keep them: any form that names a sheet of answers may add to it, and no form reaches another kind of sheet.
A save changes no cell but the answerer's own, so a lookalike drops nothing and needs no check like the one above: columns
it doesn't name are kept, a cell nobody changed stays as it was typed, and a name that differs from a column's only by
case is refused, since a sheet with both can't be read. What is left, as in the cloud: somebody who may write a form that
names the sheet and guesses a column its owner added can fill that column on their own answer. The sheet is given a
setting of its own when it is made, so sharing its folder later leaves it closed; one that can't be given it goes to the trash. Losing the
look at the columns would let a form rewrite any sheet on the computer. An app there from before this answers that the form isn't collecting.

In the app, answering, changing, taking back and voting are `{op: "form", action, args}` to `/device-workspace/own`, also
from the computer's own window: the gateway runs the tool an AI app would call (`formFromApp`), so there is one set of
rules, and the refusal the person reads is the tool's. It needs a connection even on that computer.

A computer with an older app refuses the commands, and the person is told it needs the newest one.

Tests: `engine/src/people/tests.rs`, `apps/mcp/test/localWorkspace.test.mjs`.

## Limits, on purpose

- Search finds words, not meaning, and searching every workspace at once names this one as not searched.
- Comments from an AI app use the ordinary comment tool over `store/macStore.js`, the computer as the store every other
  workspace's tools run over; the tools here move onto it one by one. Context's own keys (`.context/`) are dropped there,
  never kept in the cloud. A note's earlier versions are the computer's own (`engine/src/versions.rs`), listed, read
  and restored by the ordinary tools for its owner alone; one saved before their times were kept, or that arrived from
  elsewhere, has no time. Nobody is told of a comment yet, so `mention`, follow and mute are refused.
- Forms are answered by the ordinary form tools (`tools/localForms.js`), by whoever may read the form. Answers go to a
  `.md` note or a `.csv` sheet, and nobody is emailed about one. A new sheet is its owner's alone, as in the cloud; what
  anybody else makes on a computer is as open as its folder, so only the computer's owner makes one (by an AI app's save).
- A move on a computer, or to or from one, does not rewrite links.
- A connection whose *own* workspace is on a Mac is told to connect to a cloud one and name it.
- A Mac with an older app has no such connection, and reads as one that hasn't connected yet. One that connects but is
  from before sharing serves its owner, and tells members the app there is too old (`mac_old`).
- The whole workspace can't be opened in one setting: share its folders.
- A member who takes a name a closed note already has is told it is taken, as in the cloud.
- In a workspace born on a Mac a group is known by its name, so a group that later takes that name is let in.
- The tree marks a place shared with named people as private; the Share dialog names them.

## What a simplification would cost

Deciding everything in the cloud needs the names and places of notes the owner never shared. Deciding everything on the
Mac trusts an old list of people. Skipping the second look lets a removed member read one more note. Trusting the folder
alone opens a private note the owner drops into it. Saying "failed" for a lost answer invites a second copy. Held by
`apps/mcp/test/macPeople.test.mjs` (the attacks), `engine/src/people/tests.rs`, `apps/mcp/test/ownMac.test.mjs`,
`apps/mcp/test/localWorkspace.test.mjs`, `apps/mobile/__tests__/macSharing.test.ts`,
`apps/mobile/__tests__/relayedNotes.test.ts` and the `own` tests in `apps/desktop-tauri/crates/device-link/src/tests.rs`.
