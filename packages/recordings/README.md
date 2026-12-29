# Recording SDK

Use `createRecordingSDK` from `@context/sdk` with a recording host bound to one
signed-in account and workspace. The core has no runtime dependencies. Apps
own the association between a recording ID and a document. Capture never
requires a meeting, calendar event, or open editor.

## Browser voice note

The browser entry point is TypeScript source for a bundler like Metro.
Supply the app's private audio journal and transcript writer.

```ts
import { createRecordingSDK } from "@context/sdk";
import { createBrowserHost, type BrowserJournal } from "@context/recordings/browser";

export function voiceNotes(journal: BrowserJournal) {
  const recordings = createRecordingSDK(createBrowserHost(journal));
  return {
    recover: () => recordings.recover(),
    async record() {
      const session = await recordings.start({
        sources: ["microphone"],
        locale: navigator.language,
        transcription: { mode: "local-only" },
      });
      return session;
    },
  };
}
```

Create the service on sign-in. Call `recover()` on startup and when connectivity
returns. Call `record()` from a user gesture. Subscribe to the returned session
for state, warnings and transcript events. Device engines that report partial
text can publish it immediately. The browser emits final text per slice.
Call `stop()` to flush local capture. Keep listening for `saved` and `state`
until transcription completes or needs retry. Unsubscribe when the view closes.

The browser can capture microphone, shared system audio, separate microphone
and system channels, or one mixed stream. A share requires a browser chooser.
The installed speech pack follows the browser language and Whisper detects the
spoken language. Locale is passed to hosts as a preference. Serve the worklet
from `apps/mobile/public/assets` and the pinned speech files created by
`scripts/build-meeting-speech.mjs` on the app origin. Background preparation uses
the shell service worker. A cold offline client can still record.

## Host contract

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

## Existing clients

Meetings uses the shared chunk identifiers, recorder state machine, PCM/WAV
helpers, browser input graph, audio slices, checkpoint tap, speech worker,
fallback rules and delivery functions. Its legacy recorder API retains the
existing journal formats, system sharing UI and transcript serialization.
Native microphone drivers, the Mac bridge, Apple recognition and storage
adapters stay with the platform clients. A separate native client supplies
a `RecordingHost`. The Mac bridge still needs a durable editor receipt for
live page delivery.
