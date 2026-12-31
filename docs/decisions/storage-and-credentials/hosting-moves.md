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

**One born on a Mac gets its storage first.** A workspace made on a Mac never had any here. The first step of its move
asks for the storage every new shared workspace gets, from the same jobs: the free managed bucket, then the workspace
object (`functions/lib/workspaces/cloudRoom.ts`). That takes about 5 minutes, most of it waiting, and the move says so.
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
| Pictures, PDFs, sheets, other files | The move does not start | |

Who can read a note grows only when its owner shares it. Nothing else done on the Mac opens a note: the engine makes
every note and folder private and keeps a note closed when a move would have opened it. On the way back the workspace
object applies what was shared or closed meanwhile, and closes every note that is not where it was let in, before the
switch. Each note the engine answers with
says whether the team will read it (`team`), and the console and AI apps show that, never a guess. The alternative for
files, leaving them behind with a warning, was turned down: notes would point at pictures that are not there.

**What does not move**, each said in the review in words: a personal workspace; one with files, a published website or
notes locked with a key; notes the owner cannot open; names the Mac's engine cannot keep; a workspace not yet on its
workspace object.

### Limits

- New storage opens no folder to the team, and a move never does either. A workspace born on a Mac arrives as it was
  shared there, and otherwise readable by its owner alone.
- Storage made for a workspace whose move is then cancelled stays, empty, and the next try uses it.
- A workspace born on a Mac that is over the free plan's cap cannot move yet: the move offers no Premium, and storage
  bought for a workspace on a Mac is not made for it.
- Each return leaves one full backup on the Mac's disk.
- If a return stops halfway, the cloud's backup is partly newer than it was. Nobody opens it, and the next try finishes
  it.
- If the Mac is lost, its owner cannot yet choose to go back to the cloud's backup.
- The workspace's managed bucket catches up after a return through the usual repair.

### The tests that fail if this is reversed

- `crates/device-link/src/moves/tests/interrupted.rs` fails every call of a move in turn, both before it lands and after, with and
  without the app quitting, and checks one whole workspace each time. It also edits the cloud at every point of a copy.
- `tests/real.rs`, ignored by default, runs the Mac's code against the gateway's own route and workspace object:
  `cargo test -p context-device-link real -- --ignored`.
- `engine/src/moves.rs` and `apps/mcp/test/hostingMove.test.mjs` hold the same digest, to the letter.
- `apps/convex/__tests__/controlPlane/hostingMoves.test.ts`: another owner, member, client or Mac, a spent or
  other-way approval, and a blocked workspace all switch nothing. It also plays the making of
  storage for a workspace born on its Mac: closed to the gateway throughout, over the cap, failed and begun again.
