# Recording SDK

Use `createRecordings(scope)` from `@context/sdk/recordings` in every app.
Metro resolves the native driver for iOS and Android. A web build checks for
a validated Context desktop bridge first and uses browser APIs in a regular
tab. No platform argument or user-agent check is needed. Each app associates recording IDs
with its own documents. A calendar, a Meetings page and a widget are optional.

## One API for apps

Create one service per signed-in workspace. Bind the scope to a specific
sign-in generation. Invalidate the old service on sign-out, even if the same
person immediately signs in again.

```ts
import { createRecordings } from "@context/sdk/recordings";

const scope = {
  ownerId: account.id,
  workspaceId: workspace.id,
  isCurrent: () => currentSession() === session && currentWorkspace() === workspace,
};
const recordings = await createRecordings(scope);
await recordings.recover();

// In the Record button handler
const take = await recordings.start({
  sources: ["microphone"],
  locale: "en-US",
  transcription: { mode: "local-only" },
});
const unsubscribe = take.subscribe(event => {
  if (event.type === "partial") replacePreview(event.source, event.text);
  if (event.type === "saved") showWords(event.segments);
  if (event.type === "warning") showWarning(event.reason);
});
```

Use `recordings.capabilities` for optional features. All clients expose
`prepare`, `start`, `recover`, `transcript` and `readBase64`. Sessions expose
`subscribe`, `pause`, `resume`, `stop`, `drain`, `shareSystemAudio` and `discard`.
Call `prepare(locale)` ahead of time when helpful. A capability check never
opens the microphone. The same microphone-only example works on all three
hosts with on-device speech. The Context Mac shell requires an updated
native build. Other desktop browsers use the ordinary web driver.

Call `take.stop()` to flush capture. A stop result of `pending` means the
microphone is closed and recognition is still running. Keep listening until
the state becomes complete or blocked, then unsubscribe. Read persisted text
with `await recordings.transcript(take.id)`. Use `take.discard()` for explicit
cancellation. Call `recover()` again after a network or model failure. It
never opens a microphone. Preserve the ID in your app when recording begins.

The SDK retains audio until the corresponding transcript is durable by
default. When `capabilities.retainAudio` is true, for voice-only capture use `transcription: { mode: "off" }`. After
startup recovery, retained clips are available via
`readBase64({ recordingId, source: "microphone", sequence: 0 })`. Sequence
numbers start at zero. Storage uses app-private files on Expo and IndexedDB
on web. Apps sharing an origin or app container share its security boundary.

Cloud fallback requires `{ mode: "local-first", consentId }` and a scope with
`canUpload` and `cloud`. The SDK passes base64 audio, chunk and recording to
that callback. The app owns the network destination and consent. A failed
local-only recording stays local.

### Expo setup

Install this workspace package and the Expo peers in its package manifest.
Use a native build with the ContextRecordings Expo module. Configure microphone
and speech usage descriptions and audio background mode for iOS. Configure
Android microphone and foreground service permissions for background capture.
Expo autolinks the Swift module independently of ActivityKit. Existing Context
binaries can still use the former speech selectors during rollout.

iOS reads the growing WAV in pieces of five to ten seconds that end in a pause and protects it with a
hard link when available. A storage warning means crash recovery may be
limited. Android rotates finished AAC files and needs a cloud adapter for
transcription. An unfinished Android clip can be lost on termination.

### Browser setup

Serve the worklet under `apps/mobile/public/assets` and the speech files
built by `scripts/build-meeting-speech.mjs` from the app origin. The shell
service worker caches model files. A cold offline client can still record.
The browser supports a microphone, a shared system stream or a mix. It saves
100 ms PCM checkpoints when AudioWorklet is available. Each complete encoded
slice replaces its checkpoints in one transaction. Web Locks prevent a second
tab from recovering active speech on supported browsers. A crash can lose
samples the device or browser has yet to persist.

Both web recording and message dictation automatically use an installed
on-device language pack for temporary previews when supported. The SDK
requires local processing and passes a clone of the capture track. It
never asks the browser vendor to transcribe remotely. If previews are
unavailable or stall, the SDK uses rolling Whisper previews when the local
worker is free. An empty preview clears the current guess. Even a browser
result marked final is temporary. Whisper transcribes the recorded audio
independently. Only a failed final can trigger consented cloud fallback.

### Context desktop

The SDK selects the validated desktop bridge even when browser media APIs
are present. The bridge owns the native inputs, permissions and encrypted
queue. Standalone recording IDs are separate from meeting IDs. On Mac the
SDK persists text before confirming a chunk to the shell. Recovery reads
only the recordings tracked by the signed-in workspace. The shell never
exports audio, so audio retention and raw reads are unavailable. Standalone
desktop recordings require device speech. The shell does not send voice
notes to the Meetings cloud endpoint. The meeting integration keeps its
existing consent-gated desktop transport when device speech is unavailable.

## Building a separate Rust host

Add `context-recordings` as a Cargo path dependency on
`packages/recordings/desktop`. Use a private, exclusively owned directory for
each account and workspace. Supply a stable key from the platform keychain.
The SDK implements microphone permission requests, native inputs, resampling,
chunk rotation, encrypted files and recovery of incomplete tails.

```rust
use context_recordings::capture::{Capture, Event};
use context_recordings::protocol::Channel;
use std::sync::Arc;

let mut recorder = Capture::new(&workspace_audio_dir, key_from_keychain);
let (tx, rx) = std::sync::mpsc::channel();
recorder.start(&fresh_id, &[Channel::Mic], Arc::new(move |event| {
    let _ = tx.send(event);
}))?;
```

Start on a worker thread. Inspect the returned channels when requesting system
audio. Deliver `Event::Saved(piece)` to a worker, read with
`recorder.queue.read(&piece)`, and call `recorder.queue.done(&piece)` only
after durable delivery. Surface `Event::StorageError` and input loss to the
user. On relaunch, enumerate `queue.recordings()` and `queue.waiting(id)`.
On Mac, `local::available`, `local::authorize` and `local::decode` wrap the
shared Apple recognizer. The Rust interface leaves the transcript destination
and delivery acknowledgment to the host.

## Existing Meetings clients

The Meetings note adapter calls the same public factory and session methods.
It binds its existing durable note writer and audio queue to the SDK, so
pending notes keep their IDs and continue to drain on reconnect.
The phone and browser use the SDK's storage implementations with their existing
account bindings and formats. The Rust client uses the SDK recorder and queue
with its original metadata and keychain. Existing pending audio stays in place.
Meetings owns UI, consent, session coordination and note writes. On updated Mac shells, local meeting text is confirmed after the editor
write. Older shells retain their original delivery behavior.

## Custom hosts

Use `createRecordingSDK(host)` from `@context/sdk` for a custom platform, or
`createBrowserHost(journal)` to substitute a browser journal.


- Scope storage, consent and all writes to the original owner and workspace.
  `isCurrent()` must include the sign-in generation. On sign-out stop capture,
  invalidate the old host and apply the app's storage cleanup policy.
- Open input only for a user-authorized start. Persist the recording policy
  and journal each chunk before calling `sink.chunk`. Never await inference on
  the capture thread. Stop must release inputs even if flushing fails.
- Browser journals save 100 ms PCM fragments at 16 kHz, mono, signed 16-bit.
  Replace each set atomically with the complete encoded slice on `save`.
  For a crash, assemble remaining fragments with `wavFile` from
  `@context/recordings/wav`. Keep committed recordings out of `pending`.
  Exclude active captures in other windows and scope any leases to the account.
- Use one stable sequence per input. Persist the original policy. To narrow a
  particular slice, set its policy to local-only. Keep file handles private.
- Local inference returns final rows with recording-relative times. Return an
  empty array only for confirmed silence. Throw on failure so audio stays queued.
  A local-first request needs an explicit consent ID. Recheck it immediately
  before upload in the network adapter as well. Local-only never calls cloud.
- Commit a chunk's complete set of final segments and its receipt atomically.
  Replays with the same chunk ID must be idempotent. Return the chunk ID and
  a nonempty revision. Only then does the SDK call `confirm`. For retained
  audio, clear the pending entry and keep the local file. Recording with
  transcription off requires keep-on-device. Explicit discard removes data.
- Browser `finish` closes capture. It may run while writes of recognized text
  are pending. On a retry use the existing recording and chunk IDs. Recovery
  never opens a microphone.

## Message dictation

Use the same entry point on iPhone, Mac and web. An utterance belongs to a
single draft. It has no recording ID in the journal, transcript history or
recovery queue. Open a session in response to the microphone press.

```ts
import { createDictation } from "@context/sdk/recordings";

const speech = createDictation();
if (speech.available) {
  speech.open({
    interim: replacePreview,
    final: appendToDraft,
    ended: finishEditing,
    error: showDictationFailure,
  });
}
```

Replace the preview on each interim event. Only append finals. Call
`speech.finalize()` to stop and wait for `ended` before sending. Errors
are terminal. Call `speech.abandon()` to cancel on dismissal or draft change.
Discard any preview on cancellation or error.

Updated Apple builds use local speech directly from the microphone when
available. Web Dictate captures with MediaRecorder and uses the same local
Whisper worker and cached model as Meetings. It needs microphone access and
MediaRecorder. When native previews are unavailable, Web Audio provides
rolling Whisper previews of the latest 20 seconds. Stop transcribes the complete
clip including the last recorder event. Only local failures can reach the
optional cloud adapter. Provide both `canUpload()` to check the current
account's dictation permission and `toText(audio, signal)` to transcribe.
Without permission or while offline the SDK never uploads. Neither previews
nor draft audio enter the Meetings journal. On phones without
local support, an optional `toText(audio, signal)` enables a final-only
fallback. When `requiresConsent` is true, check current dictation consent
before opening and enforce it at the service. The fallback removes the
temporary file before upload. A cancelled request must honor the abort signal.

### Live signals

Pass `onIntensity({ mic, system, atMs })` when calling `createRecordings` in
`@context/sdk/recordings`. Values are normalized from 0 to 1. A missing input
is null. The callback is ephemeral and does not write to the note or spool.

Listen with `session.subscribe`. A `partial` event replaces the previous draft,
including an empty string to clear it. Only `saved` is durable. On supported Macs
the native recorder revises the open clip while recording. The Mac menu bar's
Voice model command selects multilingual Parakeet v3, English v2 or Apple
Speech. The model downloads on first authorized use or explicit selection.
An unavailable model leaves Apple Speech in place. Apple-only meeting capture
delivers final segments without native partials. Audio stays local for both.

A local-only microphone session can use the two streams together. Here
`scope` belongs to the signed-in owner and workspace. Wire the returned
cleanup function to Stop and screen teardown.

```ts
import { createRecordings, type RecordingScope } from "@context/sdk/recordings";

async function listen(scope: RecordingScope, meter: (value: number | null) => void,
                      draft: (words: string) => void) {
  const sdk = await createRecordings({
    ...scope,
    onIntensity: ({ mic }) => meter(mic),
  });
  const take = await sdk.start({
    sources: ["microphone"],
    locale: "en",
    transcription: { mode: "local-only" },
  });
  const unsubscribe = take.subscribe(event => {
    if (event.type === "partial") draft(event.text);
  });
  return async () => {
    try { await take.stop(); }
    finally { unsubscribe(); meter(null); draft(""); }
    return sdk.transcript(take.id);
  };
}
```
