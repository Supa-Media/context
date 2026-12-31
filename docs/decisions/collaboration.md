# Customer-owned collaboration

The owner approved one editing system for Context's people, agents, and offline
devices. Support for arbitrary external file editors is outside this change.

## Files and editing history belong together

Markdown remains readable at its ordinary path. Identity-preserving editing
state lives under `.context/collaboration/` in the same customer storage. It is
essential data, unlike a search index. Backups, transfers, and full workspace
exports must include it. A plain Markdown export remains useful, but does not
carry the history needed to reconnect an older offline device.

The console's existing note/folder ZIP download contains readable Markdown,
not a complete bucket backup. Preserving offline merge history requires a full
bucket copy including the hidden `.context/` objects. The managed-storage
migration copies all objects, including these records. Do not describe the
note ZIP as a full collaboration backup.

This explicitly extends the previous plain-files-only durability contract.
Accepted operations may briefly precede their Markdown rendering. A completed
save must include the operations in Markdown; a failed rendering keeps the
durable state available for retry. Nothing belongs in a Convex content table.

Presence is delivery and identity, not proof of saving. Losing a socket or the
last browser does not permit deletion of customer editing history. Every
device keeps its own pending edits until the storage acknowledgement covers
them. A local persistence failure must be visible.

## Live delivery is independent of saving

For durable prose, each locally persisted Yjs edit can travel immediately over
its presence socket. It does not wait for the bucket commit or replace the
HTTP save queue. A socket receipt never means Saved. Writable recipients keep
received operations in their own durable queue as well: if they type against
an uncommitted peer insertion, those dependencies must survive the author
closing their browser. Read-only recipients retain received operations locally
but cannot publish them; a fresh bucket read confirms when they are saved.

The relay does not store an authoritative document. Each frame carries a
transient bearer to authorize the sender and obtain the workspace's storage
binding through the existing two-proof boundary. It is not logged, attached to
the socket, stored, or forwarded to peers. Socket attachments contain only
server-derived grant, workspace, path, and document identities. A bounded
control-plane lookup freshly checks recipient grants and memberships; current
privacy rules and the active document generation decide delivery. Permission
failures close ineligible recipients before content is sent. Old clients
without a pinned document identity receive only content-free commit notices.

One check covers a sender's frames for ten seconds (`LIVE_RECHECK_MS`) while
the bearer and the people in the note stay the same; a sender alone is
re-checked every thirty (`ALONE_RECHECK_MS`). Checking every keystroke cost a
control-plane session, a grant lookup and the privacy state per key, a large
share of the Convex reads billed for October 2026. The owner chose ten seconds
(2026-10-30): someone whose access is taken away may go on receiving another
person's keystrokes in a note they already had open for at most that long. A
new bearer, anyone joining or leaving, or a new grant on either side asks
again at once; only a yes for everyone is reused, so a refusal is asked about
afresh; and each frame still checks every recipient's seat, grant and deadline
before anything is sent. Reverting this means checking per frame again;
`test/presence/relayV2SpeculativeUpdates.test.mjs` pins the window.

Network and authorization latency still apply. This path removes bucket writes
and a second document fetch from normal live typing; it does not promise a
fixed production delay. Lost relay messages are repaired from the durable
bucket state. Large updates can fall back to that same path.

Cursors encode positions against the durable editor document, including empty
notes, and reannounce the current selection after socket reconnects. The
presence pile draws each other editor's face on the note's breadcrumb row, and
its accessible name and the list it opens carry their names and the count
(decided by the owner, 2026-09-27, replacing a pill that repeated the names
beside the faces). Acceptance checks
must inspect those rendered elements and require separately typed characters
to appear in another browser while durable writes are deliberately held;
eventual convergence alone does not verify the live editing experience.

## One merge implementation

`packages/collaboration` owns Yjs and the operation-to-Markdown adapter. This is
the explicit exception to the gateway's previous zero-runtime-dependencies rule.
Its workspace dependency is declared, installed in CI, and deployed whenever
the package changes. Other gateway code may not import arbitrary npm packages
or Node built-ins. Using the same merge implementation on both write paths
avoids another split between console and agent saves.

A replacement from an agent is based on the exact revision it read. Diffing it
against today's live text can delete somebody else's additions. Retries must
reuse the same operation identities. A version mismatch never authorizes a
blind overwrite or a fresh seed of an existing document.

An agent's whole-note write through `write_note` is refused when the revision
it names is no longer the note's current one (decided by the owner,
2026-10-28). It used to be merged from that retained base. On 2026-10-28 an
agent wrote a website note from a version read before the owner's save; where
both had changed the same lines the merge kept the agent's words, the owner's
edit was gone, and the write reported success. `replaceText` takes
`onlyCurrent`, checked on every attempt, and `write_note` passes it and answers
the conflict with the current etag and text. The console's saves and offline
replays do not pass it and keep the exact-base merge below.
`packages/collaboration/test/currentBase.mjs` and
`apps/mcp/test/staleEtagWrite.test.mjs` fail if it is reversed.

The exact-base merge keeps everything the document gained since that base as a
peer's unseen insertion, so it must not be handed the writer's *own* typing
back. On 2026-09-30 a note typed in the browser came back as its text followed
by interleaved copies of itself: typing that had already landed as Yjs updates
was sent again as a whole-text replacement against an older base, and each
replay inserted it a second time. `replay.js` now recognizes that case from the
text: when the desired text still holds every run the document gained (most of
each run intact, so a peer's short word cannot be absorbed into letters of an
agent's rewrite), the replacement is applied as an edit of the current text;
when it only lacks gained text, nothing changes. A peer deletion the writer
never saw, or any other genuine concurrent edit, keeps the exact-base merge.
Reversing this fails `packages/collaboration/test/replay.mjs`. The engine
guard is the backstop, not the fix: a client must still never replay text it
has already sent. The browser's replay came from a rebuilt controller (a
refreshed console grant is enough) that found no local record, because an
unwritable `localStorage` handed every opener a fresh empty map, and that sent
the draft against the version the note was opened at. The in-memory fallback is
now one per tab, and a replay names the newest acknowledged revision
(`collaborationEtag`); `offlineStore.test.ts` and `fileEditor/replayBase.test.ts`
fail if either is reversed. Deleted base text is judged per run as well, so
letters of a title the writer replaced are not read as kept.

A replacement is applied once. Its base and text are remembered in the same
state write that applies it (the last 64 per document), so a resend whose first
answer was lost returns the current note instead of merging again over whatever
was edited since. `packages/collaboration/test/replay.mjs` fails if this is
reversed. It does not help when what a peer added reads the same as the writer's
own late typing: only the sender can say which it is. A replacement marked
`unseen` says it: nothing the document gained since the base is the sender's,
apart from earlier sends of the same base and text. The text is then not read as
evidence and the exact-base merge keeps both. A sender may mark it only if it
resends word for word until answered; one that sends a longer text after a lost
answer would have its words inserted twice. No app marks it yet (SUPA-415).

## Permission and identity boundaries

Every server request rechecks access. A revision token or document ID is not
authority. Reads and writes stay within the resolved workspace's storage;
internal state is never made accessible as an ordinary note. A read-only user
cannot publish operations through a socket or the HTTP endpoint.

A renamed note retains its identity. Deleting and recreating a filename must
not attach an old device to the new note. Structural changes need recoverable
ordering with content commits, not a best-effort sidecar copy after a move.
In a keyed workspace a rename moves no bytes, so its heads and state are renamed
as a journaled structural operation (`renameDocument`,
[notes-by-id](./storage-and-credentials/notes-by-id.md)); the Markdown is never read.
Encryption must never be downgraded to enable collaborative text editing.

## Safe deletion and filename reuse

R2's S3 API does not enforce the conditional delete needed by a resumable
rename. The native R2 adapter's read-then-delete is not atomic either. A passing
browser test against that adapter does not prove production lifecycle safety.
The raw provider probe must continue to report the physical capabilities.

For Context-controlled writes, the storage adapter instead atomically
replace the object with a small, content-free deletion marker using conditional
PUT. Reads and listings treat that marker as absent. A create at the same path
replaces it only by matching its current version; concurrent creates cannot both
succeed. Markers have unique nonces and are never physically cleaned up: an old
cleanup request could otherwise delete a new note at the reused path. This is
storage protocol data, including when the path used to hold an ordinary note.

A provider ETag may be a content hash, even with atomic conditional DELETE.
Delete followed by same-text recreation
can therefore reuse it: a delayed delete could still match the new note. On
supported Markdown, recreating a marker must add a unique reserved
HTML footer to the physical bytes. Later writes preserve generation uniqueness;
logical reads and downloads remove that footer. Existing untagged files remain
readable and ordinary notes are not stamped until the path is reused. Internal
metadata encodes its own document/operation identities. Valid encrypted Markdown
can carry this footer outside its envelope; it remains excluded from plaintext
collaboration, and the footer never enters the ciphertext or authentication
data. Unsupported user files, including binary attachments and drawings, cannot
reuse a logically deleted path until they have a compatible generation fence.

This has a visible cost for people copying the raw bucket: retired paths can
contain marker objects, and recreated notes can contain a reserved HTML footer.
Context downloads hide the footer and listings hide the markers; listed object
sizes can include the footer's small storage overhead. A full bucket
backup must preserve the markers and their metadata alongside editing history;
external tools must not interpret them as live Markdown notes. There is no
periodic marker cleanup in this implementation. Storage adapters must recognize
existing markers even if a later provider probe changes its capabilities.

## Large folder move bound

A folder move of at most 500 visible objects carries each collaborative
document through its identity-preserving lifecycle. Above 500 objects, Context
uses a logical cutover followed by bounded raw-object materialization. That
large-folder path currently refuses before changing privacy rules, forwarding,
move jobs, or note bytes if any Markdown source already has collaboration
history. Move such a folder in smaller batches so each note uses the lifecycle
path. This bound is a current product limitation; a logical cutover must not
strand an active document identity to make a large move appear seamless.

## What proves this works

Core tests cover simultaneous commits, retries, exact-base agent edits, and
failure between storage writes. The browser checks mount the real editor and
hooks against a local Worker and R2 with distinct fake identities. Both layers
are required: operations converging in a unit test does not prove that typing
in the product reaches those operations.

Migration, native delivery, structural changes, and permission failures remain
release gates. A successful local fake-account run is not evidence that the
production sign-in or membership service was exercised.

## Console grants are shared within a browser, independent across browsers

The editor, presence socket and agent share one in-memory, workspace-keyed
console grant cache. Concurrent requests share the same pending mint, and
switching notes reuses the live grant. Account changes discard the cache;
no bearer is persisted. Each loaded console has an ephemeral instance id.
The backend replaces grants only within the same user, workspace and instance,
so opening another browser cannot revoke an editor's token. Expired first-party
rows can be reused to keep the connections list bounded by recent instances.
Legacy clients without an instance id retain their replacement behavior.
Membership checks, scope clamping, expiry, revocation and the per-user mint
limit still apply. An instance id is a cache identity, never authority.

A consumer the gateway refused names the refused token when it asks again
(`{ rejected }`), and the cache mints only if that token is still the one it
holds. Minting for an instance revokes that instance's previous token, so a
consumer that re-minted on news another consumer had already acted on would
revoke the replacement everyone else was using. A mint that has not answered
within fifteen seconds rejects every waiter and is never cached if it answers
later; without that bound, one stalled mint was returned to every consumer for
the life of the tab. Reversing either is caught by
`apps/mobile/__tests__/consoleGrantCache.test.ts`.

## A live connection recovers on its own, and only the control plane says no

The presence socket is supervised as numbered attempts. Each attempt (mint,
handshake and welcome together) has a 20-second deadline, and every callback
from an abandoned attempt is ignored, so a late grant or a stale `onclose`
cannot open a second socket or schedule a second retry. Backoff is capped at
30 seconds, spread by jitter so a gateway deploy does not bring every console
back on the same tick, and reset by a welcome.

An OPEN socket is not assumed alive. The gateway answers every ping, so three
on-time pings with nothing heard, plus a five-second grace, replace it. A
heartbeat that ran late belonged to a throttled or suspended tab and is not
counted; that tab's socket is probed instead when it returns (focus, becoming
visible, or the network coming back). Hiding a tab is not a return.

A browser reports a refused WebSocket upgrade as code 1006, the same as a
network failure, so a socket close is never read as revocation. Two sockets in
a row that never open earn one credential refresh per run of failures, and
then it is backoff, never a mint per retry. The definitive answers are the
control plane refusing to mint (`WORKSPACE_NOT_FOUND`, `NO_SCOPES_GRANTED`)
and the gateway's `4003` close; both end the room quietly. A refreshed
credential can never restore access, because minting re-checks membership.

A note joins its room only once the server has it. A new note is written by
the first save of something typed in it, so until then the gateway answers its
room as it answers any missing note, and joining it said "Reconnecting" over
an empty page for as long as it stayed empty (SUPA-343, M10, 2026-12-24;
`isUnsaved`, `useNoteRoom`). "Reconnecting" is for a connection that was open
and is lost, or a first one that has failed three times or taken ten
seconds; before that a first connection is still opening and the header says
nothing (`FIRST_OPEN_TRIES`, `FIRST_OPEN_MS`).
`newNoteTakenName.test.ts` and `presenceRecovery.test.ts` hold both.

The durable HTTP path follows the same rule: a 401 is retried once with the
refused token named, and a 401 against the replacement or any 403 is revoked.
Its errors carry the HTTP status, not the gateway's body code; the body codes
(`invalid_token`, `not_found`) matched none of the statuses the controller
decides on, so real refusals and outages never reached them. Requests end
after 30 seconds as network failures, keeping the queue, and concurrent
repairs share one follow-up read.

`apps/mobile/__tests__/presenceRecovery.test.ts`,
`collaborationTransport.test.ts` and `durableCollaboration.test.ts` hold these
contracts on every push; the daily browser run (`apps/mcp/test/browser/verifyEditor.mjs`,
`collaboration.yml`) holds a
silent handshake and a silently dead socket against the real gateway.

## A reader that only looks starts no document

Reading a note through `read_note` normally starts its collaboration document
(head, state, seed revision) so the etag the caller gets back is the
document's; `set_visibility`, the moves and `set_encryption` compare against
that etag. Starting one costs about 15 storage calls, most of a first read. A
caller that only reads (Tex's check-in, `store.readsStartNoDocument`) is
instead served a note with no collaboration state as its Markdown, with the
Markdown's etag (`readDocumentIfStarted`). A later `write_note` against that
etag still merges: the write starts the document over the Markdown as it then
is, and its starting etag is the one the reader was given.

Why: on 2026-10-19 check-ins that read many changed inbox notes ran out of
their Worker invocation's subrequests before writing their own log, so texts
went out with no log entry and could be repeated. Widening this to every
reader needs those etag comparisons to accept the starting etag too.
`apps/mcp/test/readNoteCost.test.mjs` counts a check-in's reads and fails if a
read starts a document or costs more than 11 subrequests.

## A shared note takes typing before its document arrives

A note opens in durable mode when its version is a `c2.` one, and the device
must not invent Yjs character identities of its own, so the editor used to
stay read-only until the gateway's first read handed it the document. On a
phone with no connection that read never comes, and on a weak one it can take
the whole request timeout: a note never opened on that phone showed its words
and no cursor (Dev2, 2026-10-25). The same wait reported the note's text as
`""` whenever the first read failed or the phone was offline, and the editor
drew the note blank a moment after it opened.

Now, with nothing of the document on the device, the note takes typing at once
offline and after `DRAFT_WAIT_MS` online, as an **offline draft**: whole text,
never Yjs updates, kept in the controller's record against the `c2.` version
on screen when typing started (`apps/mobile/features/console/collaboration/offlineDraft.ts`).
When the gateway answers it goes as the exact-base replacement an older
offline draft already took, which diffs that version to the draft and applies
the result to the document as it is now, so other people's edits made
meanwhile are merged rather than overwritten. Typing during that request is
sent next, against the version that answered, and the editor binds to the
document only once the controller is ready (native and web alike). Before
then the controller reports the text the editor opened with, never the empty
document, and a kept record whose snapshot is an empty document no longer
opens the note ready.

Why not seed a local document from the text: two devices doing that would
each mint identities for the same words, and the merge would hold the note
twice. Why not wait: an offline phone is exactly who the cursor is for.
`apps/mobile/__tests__/durableOfflineDraft.test.ts` fails if a failed read
reports an empty note, if typing offline is dropped, or if a draft is merged
against a version other than the one on screen.

## A note that turns shared under the person typing keeps taking typing

A note made in the console is saved by full-text writes until something reads
it back, and the read after its rename is usually the first to answer with a
`c2.` version. The note turns shared under somebody mid-sentence: a durable
controller starts for it, and it used to hold the note read-only while it read
the note and then sent the editor's unsaved typing as a replacement — two
gateway round trips and a grant, about five seconds after every rename typed
straight through, with nothing typed in that window taken (Dev2, 2026-10-27).

Now the editor's draft (`legacyDraftFor`) with a `c2.` version to merge against
is an offline draft from the controller's first moment (`draftFromLegacy`), and
a controller that starts for a note already on screen unshared takes typing at
once (`draftWaitMs: 0`, followed across this console's rename). It goes as one
replacement, typing on top included, and still clears the full-text draft it
began as (`adopt`), matched by what that draft was. It is laid over the
device's kept record only when that record holds nothing of the note, as the
editor's draft was only ever carried onto a cold start, and nothing is saved
before that record is read. A draft with no shared version still waits for the
read.

`apps/mobile/__tests__/renameCollabFreeze.test.ts` mounts the console's file
browser and note room and fails if the note stops taking typing at any render
of the rename, or if words typed during it are lost;
`durableOfflineDraft.test.ts` fails if a kept record is written over before it
is read.

## Words waiting to sync are shown, and never typed over (2026-12-24)

An offline draft lives in the note's durable record. Opening a note looked for
waiting work in the full-text queue and the draft store, and not there. So
with sync refused (the hourly limit, or a service answering with errors) and
no shared document on the device, a reload showed the device's copy or the
server's text without the words; the restored draft left the editor `clean`,
so a late read replaced it; and the next keystroke was stored as the whole
draft, over words nobody could see (SUPA-368).

Now an open reads the record too (`keptTypingIn` in
`collaboration/record.ts`) and shows its words with the first text on screen,
over a copy included. Unconfirmed words make the editor `dirty`, and a version
arriving behind a held copy goes in under them (`arrived`). A read that comes
back without the note's shared version opens at the version the record is of,
so its controller still shows and sends the words. The words stay the record's
to send: the editor never hands them over as a draft of its own, which could
send them twice. If the editor is ever showing something else when typing
starts, the edit is merged into the kept words (`unseenWords.ts`).

While sync is turning requests away the note's foot says so and the save mark
says "Queued". Somebody who can no longer write the note is not promised a
sync, and nothing is sent for them. A held browser copy is still read-only and
still dropped when access is refused.

When sync comes back, a send can go out mid-sentence, and somebody else may have
added words at the same spot. The texts alone cannot say whose are whose ("Call
OlaCall"), so `answerEdits.ts` reads it from the shared document, which knows who
put in each piece: what was typed since goes on from this person's own words,
and a send the server took for one it already had is put in after all. That is
said only when no way of reading the pieces has the words there, pieces somebody
has taken out since included, so a line that landed and was then deleted is not
put back. A search that gives up says nothing, and such a send goes again once,
never twice, because words wrongly called missing are put in a second time.

The editor draws that merge while its person types on, and the texts cannot say
where the caret goes either: theirs after "Call Bob today." reads just as well as
theirs in the middle of it. `UnseenWords` keeps who wrote what for each merge the
editor may not have drawn yet, and the editor asks it (`placeOf`). The phone apps'
editor has no such answer and goes by the texts.
`sameSpotTyping.test.ts` runs that against the server's real merge code and
fails if either person's sentence is cut.

`apps/mobile/__tests__/unsentTypingReopen.test.ts` fails if kept words leave
the screen or are typed over, on the web, with the browser copy, or with a
device copy.

## Once a note has a sync record, its older draft counts only for words found nowhere else (2026-12-25)

A new note is first saved whole, with its typing kept as a device draft, and
then joins live sync, which keeps typing in the durable record. The draft
stayed where the note joined. With sync refused for the rest of the visit, the
next opening sent the record, the note's version moved on, and the draft, now
typed on an older version, was offered as "Yours" against the person's own newer
words. "Keep mine" wrote it over them (SUPA-456). It showed only when the send
finished before the read.

Now the record is what this device typed (`apps/mobile/features/offline/oldDraft.ts`):

- **Hand-over.** Each time the record moves, it is read back from the device, and
  the draft goes only if every word of it is there. What is in memory proves
  nothing: a record that could not be saved clears nothing. A draft with a word
  the record lacks stays, with the text the note joined live sync with (`took`).
- **On opening**, a draft whose words are all in the record, in the stored note or
  in `took` is dropped. A word that was in `took` and is gone from the record was
  deleted by its person, and does not come back. Without `took` nothing says so,
  and the draft is kept. A correction that loses no letter (case, punctuation,
  two letters swapped, one put in) still counts as held, so a typo fixed after
  the draft was written does not bring the page back; a sentence deleted before
  `took` was recorded is still offered, because nothing tells it from the only
  copy of one.
- **A draft with a word of its own** waits while the record has words to send, and
  is then offered on the two-version page, with everything else typed on this
  device in it, so "Keep mine" loses none of it.

A note with no record is restored as before, so a real change by somebody else
still shows both versions. When the record holds all of the draft, somebody
else's change is merged by live sync and no page is needed.
`apps/mobile/__tests__/oldDraftOnReopen.test.ts` fails if either half is taken out.

## Text put over the editor keeps what was typed since (2026-12-25)

The app draws a keystroke a moment after it is typed. So a text it hands back
to the editor, or fills a live room with, can be some letters behind, and
written in as it was it took them off the screen with the cursor still in
place (SUPA-455). It happened in three places as a new note went live: when
the room was filled, at live sync's first read, and when the stored text came
back.

- **Only what was typed since the last text both sides had is put in**
  (`files/liveEditorWeb/lateWords.ts`). The editor is never compared with the
  text that arrives: words only the other side has would read as deleted here,
  and letting the editor win would undo somebody else's edit. With no common
  text known, both are kept.
- **A late word travels one way.** From the moment live sync owns a note,
  `setDraft` hands typing to it (`take` in `useCollaboration.ts`) and to
  nothing else, without waiting for the page to be drawn. A key typed between
  the last draw and that moment is handed over with it.
- **It is in the note's record on this device before it is sent**, in the
  fields that were already there, so an older app can still read the record.
- A discarded draft, a settled conflict and another note still replace the
  text.

- **A new note made offline stays editable as it joins live sync.** Its queued create answers with the bucket's raw version, and the canonical reread answers with the shared `c2.` version. When the text changed in between (a server or peer edit), the draft keeps the raw base it was typed on as its ancestor and takes only the document id from the shared version, rather than going read-only until the controller's first read answers (`draftFromLegacy` in `offlineDraft.ts`, `durable.ts`). `offlineNewNoteReconnect.test.ts` fails if the editor turns read-only or drops words through that handover.

Tests: `newNoteTypedAsItSyncs.test.ts`, `offlineNewNoteReconnect.test.ts`,
`lateWords.test.ts`, `durableLateWords.test.ts` and, in `liveEditorMount/`,
`storedTextBehind.test.ts` and `liveSyncBehind.test.ts`.

## A new note whose name is taken moves on, offline as online (SUPA-457)

A note made with no signal is a queued create. When another note already had
its generated name, the create was refused and parked, and opening the app
again could restore those words onto the other note and have live sync replace
it, asking nobody.

Words typed as a new note are never put into a stored note. `restore.ts` shows
the stored note instead, and the drain (`sync.ts`) moves a generated name to
the next free one, with its create, the ops queued behind it, its draft and the
open editor. That covers notes already parked on a device. Before moving, the
stored note is read: if it holds what this device sent (in any unanswered try,
the date properties the server adds aside), the create landed and
its answer was lost, so no second copy is made. A name the person typed still
asks, and nothing is written first. A restored queued edit is replaced against
the version it was typed on, not the one just read.

`offlineNewNoteNameTaken.test.ts` and `offlineNewNoteReplacedSilently.test.ts`
fail if either note loses words.


## A closed shared note's unsent typing is sent without opening it

A shared note's unsent typing (Yjs updates the bucket has not confirmed, or an
offline draft) lives in its durable record, and only that note's controller
sends it. The controller lived only while the editor had the note open, so an
edit made offline in a note that was then closed stayed on the phone until
somebody opened that note again.

Now every launch and reconnection runs the same controller with no editor for
each record that has something to send, one note at a time
(`apps/mobile/features/console/collaboration/closedNotes.ts`). There is no
second write path. A record has one writer at a time (`noteLease.ts`): a note
the editor has open is skipped, and opening a note the background is sending
stops that send and waits for its last save before the editor reads the
record. Repeating a send cut off mid-request is safe, because the gateway keeps
a replacement by its base and text and a Yjs update applied twice counts once.
An older draft kept for review (a recovery not marked as an offline draft) is
left for the editor.

`apps/mobile/__tests__/durableClosedNotes.test.ts` fails if a closed note's
draft or updates wait for it to be opened, if an open note is sent from the
background, or if opening a note does not take it from the background sender.

## A new note joins live sync at its first save (2026-12-24)

A create answers with the bucket's own version, and a window joins live sync
only on a `c2.` one, which a read answers. A rename that landed read the note
again; a refused rename, or a note with no title, did not. That window stayed
on the old way of saving while the next person to open the note was on live
sync. The room relays nothing typed the old way to a live-sync window, yet
offered that window as the one member who saves, and lowest id wins. So half
the time the first person's words stayed on their screen, marked saved, and
were stored nowhere (SUPA-383).

Two rules, each enough to keep the words alone. The room never offers a
live-sync window to an old-way one as the writer (`electable` in
`presenceRoom/wire.js`); two old-way windows still choose exactly one. And a
first save is followed by a read (`useSharedVersion.ts`, which a queued create
already used). That read moves the editor only while nothing is unsaved, being
saved or being renamed: the next save answers with a `c2.` version itself, and
moving under it would put the editor back on a version it had left.

`apps/mobile/__tests__/presence/mixedRoom.test.ts` and
`apps/mcp/test/presence/mixedElection.test.mjs` fail without the first rule,
`apps/mobile/__tests__/newNoteJoinsLiveSync.test.ts` without the second.

## A save renders its own commit without reading it back (2026-11-03)

A whole-note save waited for nine storage round trips in a row. Two of them, after the commit, were reads of what the
save had just written: the Markdown and the pending revision before rendering, then the Markdown again to check the
rendering landed. The engine runs only on storage with verified conditional writes (`supported`), so the conditional
write's own answer already says both.

**Decision.** `commitSnapshot` tells `finalizePending` it has just committed the state (`committed`). The first
attempt then writes the Markdown on the condition that it is still the version the commit saw
(`pending.previousRawEtag`) and records the version that write answers. A refused condition means somebody changed the
Markdown meanwhile, and that goes the ordinary way, from a fresh read, as before. The Markdown is still written before
the save answers, so a completed save still includes its accepted edits.

**What a simplification would cost.** Reading back again puts two round trips on every save.
`packages/collaboration/test/roundTrips.mjs` holds a save to seven round trips and fails at nine without this, and its
race check proves a Markdown change between the commit and its rendering still ends as the accepted text.

## A save keeps one current copy of its history, and a version when the person goes idle (2026-11-04)

Every save wrote four records: a new revision file holding a full Yjs snapshot of the note's whole history plus its
text, the document's state twice (accepted, then rendered), and the Markdown. For a 68-byte note with a one-word
change that was about 1.9 KB, the text appeared about six times, and every revision ever made was kept in the backup
bucket for good. Only two things are essential: the Markdown a person reads, and the current snapshot, which is what
merges an offline edit and from which everything else can be rebuilt (decided by the owner, 2026-11-04).

**Decision.** A save writes the Markdown and the document's state, and the state carries the current snapshot
(`current: {revision, snapshot, rawMarkdownEtag}`). The backup bucket gets one copy of each key a save wrote, where it
ended, not every intermediate write. A version a person can go back to (a full revision file) is kept when they go
idle: when a save comes five minutes or more after the one before it, the state the person stopped at is kept as a
version, with no cap per hour. Taking the version never holds up a save: it is a local write in the workspace object
and the backup copy goes after the response. An older version a client still holds as its merge base is found from a
small marker the state keeps for each of its 16 most recent revisions: what that revision changed (the Yjs clocks it
moved and the deletions it made), wound back from the current snapshot, which never forgets an item because
documents keep `gc: false`. A marker holds only that change and never the whole state vector or delete set, which
grow with every edit: on a note with a long history the whole set was 39 KB of every state write, about three times
what a save wrote before, where its own change is about 180 bytes (2026-11-06).

It ships in two steps, because a writer from before it cannot read a document whose revision has no file. First the
state keeps its copy and readers prefer it while every save still writes its revision file. Once that is live
everywhere the engine runs (the gateway and the control plane), saves stop writing per-save revision files. A
document saved before then keeps its revision files, which still serve as its merge bases.

**What a simplification would cost.** Trusting the state's copy for a revision it does not name serves an older note
as the current one: a writer from before this carries the old copy along when it moves the revision on.
`packages/collaboration/test/inlineRevision.mjs` fails if that check goes, and if a load reads the revision file
again. Writing a revision file per save again, using a rebuilt base whose text does not match its marker, letting
a version that cannot be kept fail the save, or rebuilding a marker without winding back the revisions after it each
fail `packages/collaboration/test/versions.mjs`; it also fails if the markers grow past 4 KB on a long history.
Handing back or copying every intermediate write sends the document state twice:
`apps/mcp/test/collabReplaceInObject.test.mjs` "a save hands back and copies each key once" fails.

## The app opens a note through the gateway, read by the object's one engine (2026-11-11)

**What happened.** Typing in a note in the app, "This note cannot be opened safely for collaborative editing right
now" appeared and the note went blank until a refresh (Dev2, 2026-11-11). Since 2026-11-09 the apps show the device's
copy at once and let the person type while the server's read is still out. That read went to the control plane's
`files.readNote`, which ran its own copy of the editing-history engine against the workspace object, one storage call
at a time over the network, while the gateway saved the person's typing into the same history with another copy. A
read caught between two saves (or behind an update still waiting on an earlier one, `DEPENDENCY_PENDING`) gave up,
the control plane reported every such failure as `STORAGE_UNSAFE`, and the open treated that as a refusal and closed
the editor. Dev2 asked why the control plane is involved at all; it is not needed for a note's text once the note
lives in its object.

**Decision.** The app opens a note with the gateway's `POST /files/read` (`apps/mcp/src/live/noteReadRoute.js`). The
gateway judges the reader with the session's own scope and names, as `/collaboration` does, and only then asks the
object to read the note and start its history if nothing has yet (`ws.collab.read` with `start: true`), in one call
the object runs to the end before taking another. The control plane's `readNote` answers only what the gateway hands
back with 409 `not_object`: a workspace whose notes are not in its object yet, a file that is not a Markdown note, a
Tex note, and a name with no note this reader may open (missing and held back alike, so the control plane can follow
a renamed note's old address). A read the engine cannot finish is 503 `unavailable`, which the app reads as
`STORAGE_UNSAFE`. An open no longer closes the note for `STORAGE_UNSAFE` (`refusesOpen` in the app's
`browser/errors.ts`): it is raised only after the reader passed the note's access check, so the copy on screen and
the person's typing stay, with the reason said, and the live editing session catches the note up. Every other
refusal still closes it.

The editor's live session goes the same way (`apps/mcp/src/live/collaborationInObject.js`): its read
(`ws.collab.read` with `start` and `whole`), each edit (`ws.collab.commit`) and its whole-text replacement
(`ws.collab.replace` with `onlyCurrent: false`, which keeps the console's exact-base merge) each run in the object in
one call. Where the object does not hold the note whole, the gateway runs the engine through its store as before. A
commit that failed on the way is run again from the gateway, which is safe because a Yjs update applied twice is the
same document; a replacement is not, and is left to the editor's own retry.

**Since 2026-12-31 the gateway answers every read** (SUPA-93; Dev2: "we dont even need to fall back to convex"), and
`files.readNote` and `files.readNotes` are gone
([app-reads-through-gateway](./storage-and-credentials/app-reads-through-gateway.md#no-read-goes-to-convex-2026-12-31)).

Since 2026-12-24 the open also asks again, four times over about fifteen seconds, while the page shows it is loading
(`fileBrowser/retryRead.ts`). An open that asked once left a note blank after a two-second busy spell. With no note open the
editor takes no typing, since those words belonged to nothing and were dropped. When every try is spent and this
device has no copy, the page says which note didn't open, that it is safe, and offers Try again
(`browsePane/DidntOpenNote.tsx`, drawing approved by Dev, 2026-12-24); it is never a notice over an empty editor.

**What a simplification would cost.** Sending the open back to the control plane puts the second engine back beside
the first. Closing the editor on `STORAGE_UNSAFE` blanks a note under the person's fingers again:
`apps/mobile/__tests__/offlineMirrorConsole.test.ts` "a read that could not finish keeps the copy the person is
typing in" fails. Asking the object before the gateway's own `canSee` fails `apps/mcp/test/noteReadRoute.test.mjs`
"the gateway judges the reader itself"; reading without `start` fails its "opens ready to edit live" case. Committing
typing from the gateway again fails its "typing is committed inside the object"; a replacement with `onlyCurrent`
fails "the editor's whole-text replacement keeps its merge".

## An owner may purge a note's earlier versions (2026-11-30)

Asked for on the owner's behalf (Grok Bot for Seyi, 2026-11-29) after a team note quoted somebody's personal details:
the words were edited out, and the note's history still held them. Editing history is the customer's essential data
(non-negotiable 3), and that is exactly why the customer may delete it: a note's history is theirs to keep, and theirs
to take out. Documents keep `gc: false`, so deleted text stays in the current snapshot as well as in every kept
version and recovery journal. No edit removes it; only removing the history does.

**Decision.** `write_note { path, redact }` (through the six tools, `write { path, args: { redact } }`; it has no
action row of its own while Tex's capability list, which every action must be on, is frozen in this repository during
the split, so the row comes with the list's move to the contract):

- `redact: { purge: true }` purges the note's editing history (`@context/collaboration` `purgeHistory`). Accepted
  edits are rendered into the Markdown first, then every kept version, the document's own records, any recovery
  journal naming it, its head and its state are deleted, in the workspace object and in the bucket's backup copy. The
  note's text is not changed.
- `redact: { phrase, with? }` first rewrites every appearance of the phrase in the note, its comments and its mail
  lines, to `with` (`[redacted]` when not given), saved as any save is, then purges. This is the one save besides
  `write action mail` that may change mail lines, and it changes only the phrase; a phrase may hold no fence or
  comment marker, so each line keeps its time and sender.
- **Owners only**, on the role the gateway resolved for the context the call reached, never an argument, and never a
  Tex group chat's grant. The note is read as any read is, so one the caller may not see is "not found", and another
  workspace's note cannot be reached.
- **Audited without the words.** One `redact_note` audit line with the acting user, client and workspace, how many
  appearances were rewritten and how many records went. Never the phrase, its replacement or any text.
- It cannot be undone, and the call's description says so. It does not wait for a yes like an email: it lets nobody
  see anything new, and only an owner may run it.

**Mergeable after.** The note is then as one nobody has edited together: the next edit starts a new document from its
Markdown, with a new document id, and merges as any document does. A device still holding the old document is refused
as a generation mismatch and reopens the note, so the old items are never merged back in. Its unsent typing from before
the purge is lost with that refusal; that is the cost of the words really going.

**What it does not reach.** A device's offline copy until it reopens the note, an open live-typing room until its
people leave (its flush is refused the same way), anything already exported, emailed or copied, and an AI's summary
line in `activity.md`. A Tex note and an encrypted note keep no editing history here and are refused.

**What a simplification would cost.** Rewriting the phrase without the purge leaves the words in the snapshot and
the kept versions: `packages/collaboration/test/purgeHistory.mjs` reads every snapshot's deleted items and fails.
Deleting the head without checking the state again loses a save that landed during the purge ("a save that lands
during the purge"). Dropping the owner check lets an editor purge, and putting the phrase in the audit leaks it:
`apps/mcp/test/redactNote.test.mjs`. Purging only the object's copy leaves the bucket's backup copy holding the words:
`apps/mcp/test/purgeHistoryObjectHome.test.mjs`.

## `activity.md` keeps no editing history (2026-12-06)

`activity.md` is rebuilt whole on every reportable write and is never edited together: "edit it by hand and the next
write rewrites it" (`packages/shared/src/activity.cjs`). As a collaboration document with `gc: false`, its state kept
every line ever written and dropped: about 10 MB in one workspace, rewritten on every save and handed back to the
gateway for the bucket copy, which filled the gateway isolate (`projects/context-mcp-memory`, 2026-12-05; paused by
#362).

**Decision.** The root `activity.md` is not eligible for collaboration (`GENERATED_WHOLE`,
`packages/collaboration/src/eligibility.js`), as `privacy.md` is not. Both writers save it as plain Markdown with a
conditional put: the gateway (`activity/record.js`) and the control plane (`functions/lib/activity.ts`), which
already did. A write that landed since the read is refused and rebuilt from, never merged, so two writers' lines are
never spliced. It still takes a generation stamp (`eligibleForStorageStamp`). A history an older version left behind
is no longer read or rewritten by anything; removing it is a separate cleanup, outside a request.

**What a simplification would cost.** Making it eligible again brings back a state that grows with every write:
`apps/mcp/test/activityConcurrentWrite.test.mjs` ("activity.md keeps no editing history") fails. Dropping the
conditional put loses a raced line ("a write that landed since the read is re-read, not spliced").

## Carets: everybody else's, and your own other device while you type there (2026-12-31)

**Decision.** Everybody else's caret is drawn wherever a note is open: the web, the desktop app and the phone's editor.
Your own other device's caret is drawn too, labelled "You", from when it moves until it has been still for ten seconds
(Dev2, 2026-12-31: "it's fine to hide your own cursors, but we should show an active cursor"). One left parked where you
last typed is still never drawn (Dev2, 2026-10-27).

The phone's editor is a web page inside the app, so carets cross its bridge as places in the shared document, not as
offsets: the room's roster goes in (`carets`), this person's selection comes out (`selection`), and the page draws them
with the web editor's own extension (`files/webview/carets.ts`).

**What a simplification would cost.** Drawing your own caret without the time limit brings the parked one back:
`apps/mobile/__tests__/presence/ownOtherDevice.test.ts`. Dropping either message leaves the phone seeing nobody, or
nobody seeing the phone: `apps/mobile/__tests__/webviewBridge/carets.test.ts`. A note kept on somebody's computer uses
the same room, held to three accounts at once in `apps/mcp/test/localTyping.test.mjs`.
