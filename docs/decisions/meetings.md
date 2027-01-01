# Meetings

_See `docs/decisions/README.md` for the index._

Context records meetings. Not as a separate product with its own account, its own
storage and its own export button, but as a capture surface for the thing this
repository already is: **a meeting becomes plain Markdown in a bucket the
customer owns, and every AI client they have already connected can read it
through the same endpoint, with nothing to integrate.** That sentence is the
entire reason this lives here and not in a new repository. A meeting recorder
that held your meetings would be a competitor to us as much as to anyone else.

The contract every surface agrees to is `packages/meetings/src/protocol.js`.
It is the single source of truth for what a meeting *is*: the session shape, the
state machine, the events, the gateway routes, the detection inputs and the
watch's five verbs. The decisions below are the arguments behind it. Changing
one of them means changing that file, which means changing every client at once
— which is the point of having it.

### One file per meeting, and `read_meeting` is what that costs

Moved to [One file per meeting, and `read_meeting` is what that costs](./meetings/capture-and-recording.md#one-file-per-meeting-and-read_meeting-is-what-that-costs).

### A meeting note is a note, and `privacy.md` decides it with no bypass

Moved to [A meeting note is a note, and `privacy.md` decides it with no bypass](./meetings/capture-and-recording.md#a-meeting-note-is-a-note-and-privacymd-decides-it-with-no-bypass).

### Nothing joins the call

Moved to [Nothing joins the call](./meetings/capture-and-recording.md#nothing-joins-the-call).

### A browser records the whole call only if somebody hands it the call

Moved to [A browser records the whole call only if somebody hands it the call](./meetings/capture-and-recording.md#a-browser-records-the-whole-call-only-if-somebody-hands-it-the-call).

### iOS recording survives screen lock through two deliberate controls

Moved to [iOS recording survives screen lock through two deliberate controls](./meetings/capture-and-recording.md#ios-recording-survives-screen-lock-through-two-deliberate-controls).

### Transcription is cloud on the paid tier and on-device on the free tier, and that seam is disclosed, not glossed

Moved to [Transcription is cloud on the paid tier and on-device on the free tier, and that seam is disclosed, not glossed](./meetings/capture-and-recording.md#transcription-is-cloud-on-the-paid-tier-and-on-device-on-the-free-tier-and-that-seam-is-disclosed-not-glossed).

### The channel is the only speaker signal this product has, and a turn never crosses it

Moved to [The channel is the only speaker signal this product has, and a turn never crosses it](./meetings/capture-and-recording.md#the-channel-is-the-only-speaker-signal-this-product-has-and-a-turn-never-crosses-it).

### The cloud path knows *who* is asking, opaquely, and the ceiling is the control plane's

Moved to [The cloud path knows *who* is asking, opaquely, and the ceiling is the control plane's](./meetings/transcription-and-tiers.md#the-cloud-path-knows-who-is-asking-opaquely-and-the-ceiling-is-the-control-planes).

### The desktop is an OAuth client of the gateway, and it asks for the tier its meetings are filed at

Moved to [The desktop is an OAuth client of the gateway, and it asks for the tier its meetings are filed at](./meetings/transcription-and-tiers.md#the-desktop-is-an-oauth-client-of-the-gateway-and-it-asks-for-the-tier-its-meetings-are-filed-at).

### A recorder that holds a grant transcribes at the gateway, and the meeting's own record is the ceiling

Moved to [A recorder that holds a grant transcribes at the gateway, and the meeting's own record is the ceiling](./meetings/transcription-and-tiers.md#a-recorder-that-holds-a-grant-transcribes-at-the-gateway-and-the-meetings-own-record-is-the-ceiling).

### Pressing Record is the same yes, and the blocklist sees less of it

Moved to [Pressing Record is the same yes, and the blocklist sees less of it](./meetings/capture-plumbing.md#pressing-record-is-the-same-yes-and-the-blocklist-sees-less-of-it).

### A microphone is never opened for a meeting nothing will transcribe

Moved to [A microphone is never opened for a meeting nothing will transcribe](./meetings/capture-plumbing.md#a-microphone-is-never-opened-for-a-meeting-nothing-will-transcribe).

### A chunk of audio is a whole file, and every recorder cuts on the same clock

Moved to [A chunk of audio is a whole file, and every recorder cuts on the same clock](./meetings/capture-plumbing.md#a-chunk-of-audio-is-a-whole-file-and-every-recorder-cuts-on-the-same-clock).

### A client-supplied id is bounded where it enters — and, since 2026-09-05, where it lands as well

Moved to [A client-supplied id is bounded where it enters — and, since 2026-09-05, where it lands as well](./meetings/capture-plumbing.md#a-client-supplied-id-is-bounded-where-it-enters-and-since-2026-09-05-where-it-lands-as-well).

### The device is never waiting on the network, and a backlog is dropped rather than kept

Moved to [The device is never waiting on the network, and a backlog is dropped rather than kept](./meetings/capture-plumbing.md#the-device-is-never-waiting-on-the-network-and-a-backlog-is-dropped-rather-than-kept).

### Audio nobody has transcribed yet is kept on the device

Moved to [Audio nobody has transcribed yet is kept on the device](./meetings/capture-plumbing.md#audio-nobody-has-transcribed-yet-is-kept-on-the-device).

### The recorder is one interface with two implementations, and nothing above it knows which

Moved to [The recorder is one interface with two implementations, and nothing above it knows which](./meetings/capture-plumbing.md#the-recorder-is-one-interface-with-two-implementations-and-nothing-above-it-knows-which).

### The watch is a remote control, never a recorder

Moved to [The watch is a remote control, never a recorder](./meetings/watch-and-state.md#the-watch-is-a-remote-control-never-a-recorder).

### Detection judgement is a pure function, and the desktop app only collects evidence

Moved to [Detection judgement is a pure function, and the desktop app only collects evidence](./meetings/watch-and-state.md#detection-judgement-is-a-pure-function-and-the-desktop-app-only-collects-evidence).

### The state table is the client's, and a move it refuses is a client faking one

Moved to [The state table is the client's, and a move it refuses is a client faking one](./meetings/watch-and-state.md#the-state-table-is-the-clients-and-a-move-it-refuses-is-a-client-faking-one).

### `written` is the gateway's word, and a client may never say it

Moved to [`written` is the gateway's word, and a client may never say it](./meetings/watch-and-state.md#written-is-the-gateways-word-and-a-client-may-never-say-it).

### A meeting route is a reserved name, not somebody's handle

Moved to [A meeting route is a reserved name, not somebody's handle](./meetings/watch-and-state.md#a-meeting-route-is-a-reserved-name-not-somebodys-handle).

### An ack says whether the write was conflict-safe, because some buckets are not

Moved to [An ack says whether the write was conflict-safe, because some buckets are not](./meetings/watch-and-state.md#an-ack-says-whether-the-write-was-conflict-safe-because-some-buckets-are-not).

### Ingestion is idempotent by construction, because losing signal is the normal case

Moved to [Ingestion is idempotent by construction, because losing signal is the normal case](./meetings/watch-and-state.md#ingestion-is-idempotent-by-construction-because-losing-signal-is-the-normal-case).

### The human's words are never rewritten, and the generated half is disposable

Moved to [The human's words are never rewritten, and the generated half is disposable](./meetings/watch-and-state.md#the-humans-words-are-never-rewritten-and-the-generated-half-is-disposable).

### A meeting lands at an ordinary path, and nothing about it is namespaced

Moved to [A meeting lands at an ordinary path, and nothing about it is namespaced](./meetings/namespacing-and-signing.md#a-meeting-lands-at-an-ordinary-path-and-nothing-about-it-is-namespaced).

### The Mac app is signed by a workflow nobody's branch can start, and builds honestly unsigned until then

Moved to [The Mac app is signed by a workflow nobody's branch can start, and builds honestly unsigned until then](./meetings/namespacing-and-signing.md#the-mac-app-is-signed-by-a-workflow-nobodys-branch-can-start-and-builds-honestly-unsigned-until-then).

### What is deliberately not built

Moved to [What is deliberately not built](./meetings/namespacing-and-signing.md#what-is-deliberately-not-built).

### Meetings is an app with a switch, and it is on until an owner turns it off

Moved to [Meetings turned off](./meetings/turned-off.md).

### Consent is the customer's, and the product may never make recording invisible

Moved to [Consent is the customer's, and the product may never make recording invisible](./meetings/namespacing-and-signing.md#consent-is-the-customers-and-the-product-may-never-make-recording-invisible).

### The way in is on the surface each density has, and it navigates rather than records

Moved to [The way in is on the surface each density has, and it navigates rather than records](./meetings/ui-surfaces.md#the-way-in-is-on-the-surface-each-density-has-and-it-navigates-rather-than-records).

### The press records, and the indicator is the disclosure (2026-09-19)

Moved to [The press records, and the indicator is the disclosure (2026-09-19)](./meetings/ui-surfaces.md#the-press-records-and-the-indicator-is-the-disclosure-2026-09-19).

### A meeting opens in the panel, and the corner is a `+` (2026-09-19)

Moved to [A meeting opens in the panel, and the corner is a `+` (2026-09-19)](./meetings/ui-surfaces.md#a-meeting-opens-in-the-panel-and-the-corner-is-a-2026-09-19).

### The phone has a meter, and it always did

Moved to [The phone has a meter, and it always did](./meetings/ui-surfaces.md#the-phone-has-a-meter-and-it-always-did).

### ...and so does a browser, which is the third surface that drew a claim it could not keep

Moved to [...and so does a browser, which is the third surface that drew a claim it could not keep](./meetings/ui-surfaces.md#and-so-does-a-browser-which-is-the-third-surface-that-drew-a-claim-it-could-not-keep).

### Ending a meeting is not waiting for it to be transcribed

Moved to [Ending a meeting is not waiting for it to be transcribed](./meetings/ui-surfaces.md#ending-a-meeting-is-not-waiting-for-it-to-be-transcribed).

### One recording per meeting, because iOS will not let a locked phone start a second one

Moved to [One recording per meeting, because iOS will not let a locked phone start a second one](./meetings/ui-surfaces.md#one-recording-per-meeting-because-ios-will-not-let-a-locked-phone-start-a-second-one).

### A meeting is written the way a note is, because that is what it is

Moved to [A meeting is written the way a note is, because that is what it is](./meetings/notes-and-filing.md#a-meeting-is-written-the-way-a-note-is-because-that-is-what-it-is).

### The notepad holds the keyboard open, so the transport rides it

Moved to [The notepad holds the keyboard open, so the transport rides it](./meetings/notes-and-filing.md#the-notepad-holds-the-keyboard-open-so-the-transport-rides-it).

### A meeting with no readable date is shown without one, not dropped

Moved to [A meeting with no readable date is shown without one, not dropped](./meetings/notes-and-filing.md#a-meeting-with-no-readable-date-is-shown-without-one-not-dropped).

### A meeting nobody addressed goes to the recorder's own workspace

Moved to [A meeting nobody addressed goes to the recorder's own workspace](./meetings/notes-and-filing.md#a-meeting-nobody-addressed-goes-to-the-recorders-own-workspace).

### A refusal is a sentence this app wrote, and it maps the codes the server sends

Moved to [A refusal is a sentence this app wrote, and it maps the codes the server sends](./meetings/notes-and-filing.md#a-refusal-is-a-sentence-this-app-wrote-and-it-maps-the-codes-the-server-sends).

### The note says the meeting is over, and Copy is the file in the bucket

Moved to [The note says the meeting is over, and Copy is the file in the bucket](./meetings/notes-and-filing.md#the-note-says-the-meeting-is-over-and-copy-is-the-file-in-the-bucket).

### A day's meetings are in order even when an undated one is on the list

Moved to [A day's meetings are in order even when an undated one is on the list](./meetings/notes-and-filing.md#a-days-meetings-are-in-order-even-when-an-undated-one-is-on-the-list).

### Android is prepared, not shipped

Moved to [Android is prepared, not shipped](./meetings/android-and-sessions.md#android-is-prepared-not-shipped).

### A `finalizing` session has a deadline, because the gateway does not need one

Moved to [A `finalizing` session has a deadline, because the gateway does not need one](./meetings/android-and-sessions.md#a-finalizing-session-has-a-deadline-because-the-gateway-does-not-need-one).

### Silence is not a transcript, and the engine's own evidence is what says so

Moved to [Silence is not a transcript, and the engine's own evidence is what says so](./meetings/transcription-evidence.md#silence-is-not-a-transcript-and-the-engines-own-evidence-is-what-says-so).

### A session that captured nothing is not filed

Moved to [A session that captured nothing is not filed](./meetings/capture-integrity.md#a-session-that-captured-nothing-is-not-filed).

### A recording that has outlived its own capture is failed, not counted

Moved to [A recording that has outlived its own capture is failed, not counted](./meetings/capture-integrity.md#a-recording-that-has-outlived-its-own-capture-is-failed-not-counted).

### The call's audio is asked for at every meeting, and a dead track is no call audio

Lives in [capture-integrity](./meetings/capture-integrity.md#the-calls-audio-is-asked-for-at-every-meeting-and-a-dead-track-is-no-call-audio-2026-10-24).

### A finished meeting leaves the browser once its note holds it

Lives in [capture-integrity](./meetings/capture-integrity.md#a-finished-meeting-leaves-the-browser-once-its-note-holds-it-2026-12-31).

## A segment id names its own meeting, and both sides check it

Moved to [A segment id names its own meeting, and both sides check it](./meetings/segment-and-refusal.md#a-segment-id-names-its-own-meeting-and-both-sides-check-it).

## The phone had one barrier where the desktop has four, and both halves are named

Moved to [The phone had one barrier where the desktop has four, and both halves are named](./meetings/segment-and-refusal.md#the-phone-had-one-barrier-where-the-desktop-has-four-and-both-halves-are-named).

## The count is a kind, not a number, and every one of these guards reads an id

Moved to [The count is a kind, not a number, and every one of these guards reads an id](./meetings/segment-and-refusal.md#the-count-is-a-kind-not-a-number-and-every-one-of-these-guards-reads-an-id).

## A refusal is shown with the reason the gateway gave for it

Moved to [A refusal is shown with the reason the gateway gave for it](./meetings/segment-and-refusal.md#a-refusal-is-shown-with-the-reason-the-gateway-gave-for-it).

## The seventh key became a row in the `+`, and the route it guarded did not move

Moved to [The seventh key became a row in the `+`, and the route it guarded did not move](./meetings/evidence-and-builds.md#the-seventh-key-became-a-row-in-the-and-the-route-it-guarded-did-not-move).

## A permanent, correct refusal is not the same fact as a transient one, and must not share its sentence

Moved to [A permanent, correct refusal is not the same fact as a transient one, and must not share its sentence](./meetings/evidence-and-builds.md#a-permanent-correct-refusal-is-not-the-same-fact-as-a-transient-one-and-must-not-share-its-sentence).

## The engine's own evidence travels to the recorder, because a Worker's log is not a place a person can read

Moved to [The engine's own evidence travels to the recorder, because a Worker's log is not a place a person can read](./meetings/evidence-and-builds.md#the-engines-own-evidence-travels-to-the-recorder-because-a-workers-log-is-not-a-place-a-person-can-read).

## A build is what shipped, not what merged — two "the fix did not work" reports were one build

Moved to [A build is what shipped, not what merged — two "the fix did not work" reports were one build](./meetings/evidence-and-builds.md#a-build-is-what-shipped-not-what-merged-two-the-fix-did-not-work-reports-were-one-build).

## A resumed meeting is a new part spliced into the note it already has (2026-09-23)

Moved to [A resumed meeting is a new part spliced into the note it already has (2026-09-23)](./meetings/evidence-and-builds.md#a-resumed-meeting-is-a-new-part-spliced-into-the-note-it-already-has-2026-09-23).

## A homepage visitor can record a two-minute demo meeting, into their tab (2026-09-28)

The owner asked for context.lc's visitors to try a meeting rather than read about one. The homepage points the app's one meetings controller at the tab: an in-memory store, and the ordinary `createConvexGateway` writer over the visitor's local notes, so the note lands at `inbox/meetings/` in the homepage's tree (made by the first meeting) and is gone on reload, like every other visitor edit. The recorder, the panel, the phone screen and the note are the console's own; nothing is homepage-only UI.

Words need transcription, and `transcribeChunk` refuses anybody without an account. So `transcribeDemoChunk` is a second, narrow door, and the first is untouched: two minutes per meeting (refused past it server-side, and the app stops there), a cap on each chunk's size, a per-tab allowance keyed by a random id, and a budget shared by every visitor, per minute and per day, which is the bound that holds against minted ids. It writes `rateLimits` and nothing else. Reversing this means visitors record silence; widening it means paying for anonymous inference without a ceiling. `apps/convex/__tests__/meetingTranscribe/demo.test.ts` fails if a bound goes.

## Meeting summaries (2026-10-09)

Moved to [Meeting summaries](./meetings/summaries.md): the model fills a tool and our code writes the Markdown, the same on every plan under a daily ceiling, started by opening the note.

## The meeting page (2026-12-27)

Moved to [The meeting page](./meetings/meeting-page.md): the note page with a little added, one floating recorder, Resume beside the facts under the title, a recording pill at the top of every page, and one table of every meeting.

## Joining from the calendar (2026-10-27)

Moved to [Joining from the calendar](./meetings/joining-from-the-calendar.md): one press opens the call and starts the notes, never none; only known call hosts open; a browser is two presses in the same spot.

## Cloud transcription consent (2026-10-28)

Moved to [Cloud transcription consent](./meetings/transcription-consent.md): no audio goes to cloud transcription without the account's current yes to the named provider; every boundary refuses without it, and Settings takes it back mid-recording.

## A browser tab that is recording keeps its meeting, and a short note is completed, not trusted (2026-11-30)

A 39-minute meeting recorded in a browser was filed as its first two minutes. Every tab of context.lc shares one `localStorage`, and `recoverInterruptedRecordings` ended any meeting it read back as `recording`, on the phone's argument that no other process can be holding its microphone. A second tab is that other process. It filed the meeting early; when the recording tab ended it, its create-only write met that note at its own path, read the `CONFLICT` as "already written", and the rest was written nowhere but the device.

Two rules close it. The tab that records holds a Web Lock named for the meeting until End (`features/recordings/recordingLease.ts`); recovery leaves a leased meeting alone, and the browser drops the lock when that tab closes or crashes, so a dead tab's meeting is still recovered as before. And a finalize that meets its own note no longer trusts it to be complete: `missingMeetingPart` (`@context/meetings/missingPart`) reads what the note lacks by its last clock and its words, and the writer splices that tail in after a seam over the version it read, keeping the note's own text byte for byte. Removing the lease brings back the early filing (`__tests__/meetingsController/twoTabs.test.ts`); removing the completion brings back the silent drop (`__tests__/meetingsNoteCompletion.test.ts`, `packages/meetings/test/missingPart.test.mjs`).

## A meeting's project is one line of its note (2026-12-31)

A meeting can belong to a project. Its note says so in one front matter line, `project: SUPA-12`: the project's own ID and nothing else, so a renamed or moved project keeps its meetings, and with no Projects app here it is a property like any other. The line is written only when there is one, so notes without a project read as they always did. Until the meeting ends its page sets it (`setProject`); from then on it is a property of the note, edited there. A project set or changed after the note's first save is written as the note is finished, unless somebody gave the note itself another one meanwhile: theirs stays. The gateway writes the whole note again when a finish is retried, and a finished note keeps the project it has, in whatever form it was written. What is not an ID is passed over, and never refuses a meeting.

Turned back by: `packages/meetings/test/project.test.mjs`, `meetingsController/meetingProject.test.ts`, `apps/mcp/test/meetings/project.test.mjs`.

## A meeting is saved as it records, healed on opening, and keeps its workspace (2026-12-01)

The app and web writer save a recording meeting into its note about once a minute (`checkpoint.ts`, `noteSplice.ts`): the first save creates the note at the path finalize will use, later saves and the finalize add only what the note lacks, with no seam, and the finalize sets `status: complete` and adds the typed notes. The path and first title ride on the record, so a rename mid-meeting keeps one note and moves its heading. A failed save is logged and never parks the recording. A resumed part is not checkpointed; its finalize splices it in as before.

Opening the app checks each finished meeting this device still holds against its note, once (`healFinishedNotes`, `noteChecked`), and adds what the note lacks, logging `meeting_note_completed`. A workspace switch asked for while a meeting records waits for its end, because the switch dropped the meeting's projections and its words with them.

Simplifying any of this back costs a meeting's words living only on one device again. `saveAsYouGo.test.ts` and `workspaceSwitch.test.ts` fail if it is reversed.

**A stopped app does not strand a meeting (2026-12-31).** Words are added to a live note only over a save the server answered, so that a phrase somebody took out never comes back. That proof used to live in memory, so a crash or a dropped reply mid-save left the note saying `recording` for good. Now the checkpoint carries it: `settled` when the last save was answered, and `trying`, written to the device before a save is sent. `settle` finds out what became of a `trying` save without ever comparing the note's words. The note's own receipt answers first, for a save that reworded nothing already there. Otherwise the same save goes again against the same version, which a workspace object takes once while it is among that note's last 64 (`packages/collaboration/src/replace.js`). Where a version is only a hash of the text a second send proves nothing, so the words stay on the device. A meeting discarded while the device writes is asked about again just before the send. A meeting stopped between Record's first two writes is removed when it holds no words, typed notes, sound or note, and is saved as an interrupted one otherwise. `stoppedAtEachStep.test.ts` stops the app at every step and wants one whole note each time; `unansweredSave.test.ts` holds the words that must stay out.

**A meeting that ended is always finished (2026-12-31).** Where nobody can say whether words the note lacks never arrived or were taken out, finalize no longer refuses the whole meeting. It closes the note with what it has and what was typed, and names the other phrases on the device (`leftOver`) before it writes, so an app that stops in between still knows the note is short. The words are never added by themselves: the meeting says some are only on this device, and Retry adds them once, after a seam that says when they begin. A meeting an older build parked is asked again when the app opens. `leftOver.test.ts` fails if any of this is reversed. A clip can also be heard after the note was finished, when the answer to finishing it was lost. The times then match, so the words are compared as well (`lacking`): phrases missing whole are named the same way. When somebody has changed words, added some or split a line, nothing is said, because nobody can tell. A whole phrase somebody took out in that time can't be told from one never written, so it is named too, and comes back only if the person presses Retry. A full browser may refuse to write the names down. The note is finished all the same, since what was typed would otherwise be in memory alone, and the next finish names them again. `lateWords.test.ts` holds this.

**"Nothing was captured" lasts only while it is true (2026-12-31).** A meeting that cannot be sent six times is parked, and one with nothing in it is told so with no Retry. When that happened before anybody spoke, the refusal stayed and the words that came later were never sent. The first words or typed note now lift it (`standingRefusal`), also when they arrive while the sixth send is out, and a meeting an older build left that way is lifted when the app opens. `spokenAfterEmpty.test.ts` fails if any of this is reversed.

**Discarding a recording moves its saved note to the trash (Dev2, 2026-12-31).** The note is saved while the meeting records, so a discard that left it kept the transcript the person was told is deleted. Only a meeting still recording is discarded this way: one that has ended keeps the note already saved, which is what "Delete the rest" in Settings promises, and a part added to an earlier note never touches that note. The words and the sound leave the device first and the note goes last, over the version read and only when it carries this meeting's id. It can be restored from the trash. Until it has gone, the discard marker keeps the note's path and says so on that meeting (`removal`): `waits` is asked again by itself, when the connection is back and when the app opens, and `stays`, a note this person may not move or a workspace silent for a day, is let go when they press again. A save already sent is waited for, and one nobody answered is looked for again, so it cannot make the note after the discard. A note moved somewhere else while it was recording is not followed. `discardedNote.test.ts` fails if any of this is reversed.
