/**
 * Everything the rest of the app is allowed to know about capturing audio.
 *
 * One module, one interface. Nothing above this line imports an Expo audio
 * module, asks about a permission, or branches on a platform — which is the
 * point: audio capture is the part of this feature that differs most between
 * iOS, Android and a browser, and it is also the part that is not built yet.
 * Keeping it behind `MeetingRecorder` means the notepad, the queue, the sync
 * and every screen are finished and tested without it, and turning it on later
 * is one new implementation of five methods rather than a change to any of them.
 *
 * ## What ships today, honestly
 *
 * Real capture on iOS and Android (`audio.ts`, `expo-audio`) and in a browser
 * (`audio.web.ts`, `getUserMedia` + `MediaRecorder`), all transcribing in the
 * cloud through the one `ChunkTranscriber` seam. `notesOnlyRecorder` is still
 * what a browser gets when it is missing either half of the capability — see
 * `notesOnly.ts` for why it says what it says. Android's own JS is ready, and
 * this build's Android binary is not: no keystore, no build, no store
 * submission until the owner says go (`docs/decisions/meetings.md`, "Android
 * is prepared, not shipped").
 *
 * A notes-only recorder captures **nothing**: it reports `audio: false` with a
 * reason, runs the clock, and emits no segments. A meeting recorded with it is
 * the person's own typed notes and nothing else, which is a real and useful
 * product — the reference experience is a notepad first — and it is drawn as
 * exactly that rather than as a recording that silently produced no transcript.
 *
 * That is the rule this repo already applies to `writeClipboard` returning
 * `false` on native and `useUnsavedGuard`'s documented native no-op: an absent
 * capability is reported, never faked.
 *
 * ## Why transcription is a separate thing from capture
 *
 * Supported Apple devices prefer local speech. Other devices can use the
 * consent-gated cloud route. A `MeetingRecorder` emits `TranscriptSegment`s and says where
 * they came from (`transcribesAt`). A cloud recorder is one that ships chunks
 * out and emits what comes back; an on-device one is one that runs a model and
 * emits what it produced. Everything above this file sees the same segments and
 * the same `id`-stable, re-sendable contract the protocol specifies.
 *
 * What is deliberately **not** in this interface is any way to get at the audio
 * itself. Nothing above here can hold it, write it down, or attach it to a
 * note, which is what makes "audio is transient" a property of the code rather
 * than a promise in a document.
 *
 * ## Where the pieces are
 *
 *  - `./audio.ts` — the phone, both platforms. `expo-audio`, statically
 *    imported because it is in `native-deps.json` `core`; the audio session
 *    (including the `mixWithOthers` line that keeps a Zoom call's microphone,
 *    on iOS and Android alike), rotation, the interruption handling, and the
 *    shared `allowsBackgroundRecording` switch that keeps iOS capture alive in
 *    the background and starts the foreground service bundled by `expo-audio`
 *    on Android.
 *  - `./audio.web.ts` — the browser. Metro resolves it for the web build, which
 *    is why nothing above this file branches on a platform.
 *  - `./segments.ts` — the wall clock and the chunk-id scheme both halves share.
 *  - `../../recordings/transcriber.ts` — the seam the chunks go out through, and the module
 *    seam a test substitutes so no test here touches the network.
 *  - `../../recordings/notesOnly.ts` — the honest refusal, for a browser that cannot record.
 *
 * The optional Apple host is probed without requesting permission. Only
 * an explicit recording asks for speech recognition access.
 */

// One production entry point for every device. Raw audio and transcriber
// injection stay private to features/recordings. The controller receives only text.
export { appRecorder as createRecorderFor } from "../../recordings/appRecorder";
export { notesOnlyRecorder } from "../../recordings/notesOnly";
export type { AppRecorder as MeetingRecorder, CaptureOptions, RecorderCapability, RecorderError, RecorderState } from "../../recordings/recorder";
export { fakeRecorder, fakeSegment, type FakeRecorder } from "./fake";
export { SEGMENT_MS } from "@context/recordings/chunks";
export {
  STOP_ASKING_AFTER,
  askForCallAudioAgain,
  callAudioGivenUp,
  noteCallAudioShare,
  onCallAudioMemory,
  readCallAudioMemory,
  type CallAudioMemory,
} from "../../recordings/callAudioMemory";
export { MAC_APP_URL, browserName, onMac, onPhoneOrTablet, type BrowserName } from "../../recordings/browser";
// Context's own recording service, handed on to the controller. New code imports it directly.
export * from "../../recordings";
