# Storage and credentials: moving a workspace between Context Cloud and a Mac

### A workspace moves by copying, comparing and one switch; nothing is deleted

*Asked for by Dev2, 2026-12-31 (SUPA-544).* Until now a Mac could only host a workspace that was made empty for it.
An owner can now move a shared workspace from Context Cloud to their own Mac, and back.

**The switch is one field.** `workspaces.localServerHash` says which Mac holds the live notes. While it is set the
control plane gives out no storage binding (`getBindingRow`), so the cloud copy is a backup nobody opens. Moving back
clears it. Both directions need the primary owner's approval, given in the console, good for five minutes, for one
direction and one use (`functions/lib/workspaces/hostingMoves.ts`). Only the Mac app's own client can spend it.

**The Mac does the copying**, a bounded step a call, under its own grant
(`apps/desktop-tauri/crates/device-link/src/moves.rs`). Nothing runs between two calls. The page passes a direction and
the approval, and never sees a note, a path on disk or the server's id.

To the Mac:

1. List the cloud's folders and notes, and read each text into a copy that nothing lists or opens (`moving`).
2. List again. What was edited, moved, added or deleted during the copy is copied again.
3. With the approval: hold the cloud still for writers (a 90-second lease the Mac renews), list and read what changed
   once more, and compare. The comparison is one digest over every id, path, text hash and whether the team reads it,
   computed from what is really stored on each side.
4. The workspace object compares that digest with its own and closes. Only then is the control plane asked to switch.
5. The copy becomes the workspace on the Mac in one rename.

Back to the cloud, the Mac lists what the cloud has, sends what differs, and repeats until there is nothing left to
send. With the approval it stops changes on the Mac, sends the last ones, and the switch happens only if both digests
match. The Mac's copy is then renamed to `backup-<n>` and is not listed.

**Files move with the notes.** *Asked for by Dev2, 2026-12-31, replacing the first version, which refused a workspace
that had any.* A workspace has two kinds of file: one in a folder, with a row and an id (`files/<id>.<ext>` in its
bucket), and a picture or a PDF inside a note, which has a name in `.context/assets/images/` and no row. Both are carried,
counted in the review and covered by the digest, by the version the bucket itself gives, never the one on the row.

- *Where the bytes go through.* Only the gateway opens the bucket (`apps/mcp/src/http/movingFiles.js`). It looks at the
  bucket for each step that counts files and tells the workspace object what it found; the object says which file is
  whose (`src/workspaceStore/hostingFiles.js`). A picture is put in a bucket without asking the object, so after the
  object closes the bucket is looked at once more, and a difference lets the cloud go.
- *On the Mac* a file is kept beside the notes under the SHA-256 of its bytes (`engine/src/files.rs`). A `.csv` or `.html`
  is text there, as the editor saves it, and a file again in the cloud.
- *In pieces.* 4 MB a call each way, 512 KB between the console and the Mac. A break carries on from the last whole
  piece, over a quit too. A file is put in its place only once its hash is right; one that came broken is dropped and
  asked for again. Every file is read back from the disk before the switch.
- *Room.* The review says so when the disk is too small for the workspace and 200 MB beside it, and nothing starts.
- *The bucket while a Mac holds the notes.* `/gateway/binding` answers nobody, with one exception: a request naming the Mac
  that holds the workspace (`movingBackFrom`), under the owner's own grant for the desktop app. Another Mac, another
  owner's app, an editor and the owner's other clients get no binding. The answer is used for one step and never kept.
- *An older Mac app* does not say it keeps files. It is told how many there are, in the words it always had, and the move
  does not start. That count now includes pictures inside notes, which the first version left behind without a word.

**One born on a Mac gets its storage first.** A workspace made on a Mac never had any here. The first step of its move
asks for the storage every new shared workspace gets, from the same jobs: the free managed bucket, then the workspace
object, which is its home from that first storage and opens empty (`functions/lib/workspaces/cloudRoom.ts`). It can take a
few minutes, and the move says so.
Nothing is ever bought: a workspace over the free plan's 1,000 notes (while pricing is on), or on a deployment that
offers no free storage, is told so in the review and stays on the Mac. Looking at the review makes nothing.

While it is being made the notes are live on the Mac, so `getBindingRow` still answers nothing. Only the jobs that make
the storage may open it: they pass `settingUp`, which works only once `workspaces.localCloudAt` says the owner started a
move. The gateway, the members and every other reader never pass it. When the storage is whole and its own key has
answered, the object is marked as held by that Mac (`adopt`), and the move goes on as any return: the same sending,
digest, approval and switch. If a job fails, the move says so, and only the owner's next press begins it again.

**A failure leaves it where it was.** Before the switch the original is untouched and usable. The unfinished copy is
kept so that a retry copies only what is missing; Cancel removes it.

**A refused switch takes the approval with it.** When the same Mac is told no, the control plane clears the owner's
approval in the same mutation, so an earlier call for the same switch that arrives late finds nothing to spend. Trying
again asks for a new approval. A refusal to another Mac clears nothing.

**A lost answer is asked again.** Each side writes down that it asked before it asks. Until the answer is heard, neither
side takes a change: one that landed on the losing side would be lost. The Mac asks again when the owner opens the
workspace, and the control plane gives the same Mac the same answer. The hold in the cloud ends with an answer, never
with the clock once the control plane has been asked (`src/workspaceStore/hostingMark.js`).

### What happens to everything that is not a note's text

| What | To the Mac | Back to the cloud |
| --- | --- | --- |
| Folders and names | Kept, with their ids | A rename or move on the Mac is made there as one |
| History | Stays in the cloud copy | Carries on: a changed note is saved as a new version. Versions made on the Mac stay on the Mac |
| Members, groups, folder and note access | Stay in the cloud and stay in force: people open, search and, where they may, change it through the Mac while it is awake ([how](../gateway-protocol/local-workspace-reach.md)) | In force, with what the owner shared or closed meanwhile. Somebody removed meanwhile stays removed |
| Links, and shares with people outside the workspace | Open nothing meanwhile | In force again |
| A note the team cannot read | Private on the Mac | Its own rules again. One made private on the Mac, or put in a private folder there, is closed before anyone can open it |
| A note made on the Mac, or moved there out of a private place | | Closed to everybody else, even in a folder they read, unless its owner shared it on the Mac |
| A note deleted on the Mac | | Goes to the workspace's trash |
| A note the Mac never had | | Left alone |
| Pictures, PDFs, sheets, other files | Kept, with their ids and names, byte for byte | New and changed ones are sent. Access as for a note: a new one is closed to the team unless they read it on the Mac. A changed one replaces the cloud's, and its earlier bytes stay on the Mac |
| A picture inside a note, no longer named by any | Kept | Kept: a move never deletes one |

Who can read a note grows only when its owner shares it. Nothing else done on the Mac opens a note: the engine makes
every note and folder private and keeps a note closed when a move would have opened it. On the way back the workspace
object applies what was shared or closed meanwhile, then closes every note, file and folder that is not where it was let
in, whatever was shared before it moved, before the switch. A return asked again that can't open the files answers 503 and
never no: the control plane may have switched already, and a Mac told no would take edits again. Each note the engine answers with
says whether the team will read it (`team`), and the console and AI apps show that, never a guess.

**What does not move**, each said in the review in words: a personal workspace; one with a file over 25 MB, a
published website or notes locked with a key; notes the owner cannot open; names the Mac's engine cannot keep; a workspace not yet on its
workspace object.

### Limits

- A file is at most 25 MB on a Mac. A bigger one is named and the move does not start. What a pasted picture may be is
  the cloud's 5 MB.
- A PDF or a picture in a folder opens in the computer's own app, from its downloads. The editor shows pictures in notes
  only, as in the cloud.
- Pictures from other websites are not drawn in a workspace on a Mac: Context Cloud fetches them, and would learn what
  a note there names.
- New storage opens no folder to the team, and a move never does either. A workspace born on a Mac arrives as it was
  shared there, and otherwise readable by its owner alone.
- Storage made for a workspace whose move is then cancelled stays, empty, and the next try uses it.
- A workspace born on a Mac that is over the free plan's cap cannot move yet: the move offers no Premium, and storage
  bought for a workspace on a Mac is not made for it.
- Each return leaves one full backup on the Mac's disk.
- If a return stops halfway, the cloud's backup is partly newer than it was. Nobody opens it, and the next try finishes
  it.
- Links, pins and recents follow what was renamed on the Mac only after the switch back (`claim` in
  `functions/linkRepairs.ts`): names arrive a round before the rules that may have closed them.
- If the Mac is lost, its owner cannot yet choose to go back to the cloud's backup.
- The workspace's managed bucket gets each note the Mac brings back as the object takes it, from the object's own bytes
  (`backUp` in `movingFiles.js`). A bucket that fails is logged and never fails the move; that note's copy catches up at
  its next save. Older versions follow with later saves, a few at a time; until then only the object has them.

### The tests that fail if this is reversed

- `crates/device-link/src/moves/tests/interrupted.rs` fails every call of a move in turn, both before it lands and after, with and
  without the app quitting, and checks one whole workspace each time. It also edits the cloud at every point of a copy.
- `tests/carried.rs` beside it: a big file over a quit, a piece that came bent, a file damaged on the disk, a disk that is
  too small, and files made, changed and renamed on the Mac.
- `apps/mcp/test/hostingFiles.test.mjs`: every file in a plain and a sealed bucket, one that lands during the switch, a
  broken send that is kept nowhere, and nobody else's Mac, name or grant reaching one.
- `apps/mobile/__tests__/deviceBytes.test.ts`: the console's side, against a stand-in and, with `CONTEXT_ENGINE`, the engine.
- `tests/real.rs`, ignored by default, runs the Mac's code against the gateway's own route and workspace object:
  `cargo test -p context-device-link real -- --ignored`.
- `engine/src/moves.rs` and `apps/mcp/test/hostingMove.test.mjs` hold the same digest, to the letter.
- `apps/convex/__tests__/controlPlane/hostingMoves.test.ts`: another owner, member, client or Mac, a spent or
  other-way approval, and a blocked workspace all switch nothing. It also plays the making of
  storage for a workspace born on its Mac: closed to the gateway throughout, over the cap, failed and begun again. The
  storage of a workspace on a Mac opens for that Mac alone.
