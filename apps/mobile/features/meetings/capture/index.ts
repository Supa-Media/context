import type { RecorderState } from "@context/recordings/recorder";
import type { TranscriptSegment } from "../protocol";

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
 *  - `./transcriber.ts` — the seam the chunks go out through, and the module
 *    seam a test substitutes so no test here touches the network.
 *  - `./notesOnly.ts` — the honest refusal, for a browser that cannot record.
 *
 * The optional Apple host is probed without requesting permission. Only
 * an explicit recording asks for speech recognition access.
 */

/** Where the words are produced. The product's two tiers, as a type. */
export type TranscribesAt = "device" | "cloud" | "nowhere";

/** The SDK tracks device state separately from a meeting's note lifecycle. */
export type { RecorderState };

export interface RecorderCapability {
  /** Whether this build can capture audio at all. */
  audio: boolean;
  /**
   * Whether this build can hear the **machine's own** audio — the far side of
   * a call on headphones — as well as the microphone.
   *
   * True in two places and false everywhere else, and the two are not the same
   * thing underneath. Inside the desktop shell it is a **loopback tap** — and
   * false there too on a build macOS has not verified, because a tap is
   * ScreenCaptureKit and an unsigned app is refused one, so it is asked of the
   * shell at runtime rather than inferred from the fact that a shell is
   * present: `docs/decisions/desktop.md`'s rule — *`version` gates the shape;
   * `capabilities()` gates the feature.* In a browser it is a **source the
   * person hands over**, through `getDisplayMedia`, mixed into the recording —
   * see `systemAudioNeedsPicker` below, which is what keeps the two from being
   * offered in the same words.
   *
   * It is on this interface rather than only inside the recorders because the
   * **sheet** has to know: a switch offering something this machine cannot do
   * is exactly what `docs/decisions/meetings.md` forbids, and a phone — which
   * can do neither — must go on saying plainly that the far side of a call is
   * not in the recording.
   */
  systemAudio: boolean;
  /**
   * Whether turning `systemAudio` on costs the person a source picker.
   *
   * The desktop shell's loopback tap is silent: the switch is on, the machine's
   * output is in the recording, and nothing is asked again. A browser cannot do
   * that — it has to ask for a tab or a screen, every meeting, and the person
   * has to tick the option that shares that source's audio. Same capability by
   * the name on this interface and a genuinely different thing to agree to, so
   * the **sheet** has to be able to tell them apart: `false` offers the switch
   * as the shell's, `true` says a picker is coming and what to pick.
   *
   * It is a second field rather than a third value of `systemAudio` because
   * every caller that only asks *"is this on offer"* — the controller, the
   * recorders themselves — reads a boolean and is right, and only the one
   * surface that writes a sentence about it reads this.
   */
  systemAudioNeedsPicker: boolean;
  transcribesAt: TranscribesAt;
  /**
   * Why not, in words somebody can read, when `audio` is false. `null` when it
   * can. Never a code and never empty: this sentence is what the live screen
   * puts on the glass in place of a transcript chip.
   */
  unavailableReason: string | null;
}

/**
 * A capture session.
 *
 * The five verbs are the protocol's states — `start`, `pause`, `resume`, `stop`
 * — plus subscription. They are deliberately **not** the session's state
 * machine: `MEETING_TRANSITIONS` is what decides whether a move is legal, this
 * only does it. A recorder that refused a move would be a second, silent copy
 * of that table.
 */
export interface MeetingRecorder {
  readonly requiresDurableStore?: boolean;
  /** Tab-only retry queue, never mixed with device storage. */
  visitorAudio?: { spool: import("./spool").AudioSpool; current(): boolean };
  forgetVisitorAudio?(id: string): Promise<void>;
  readonly capability: RecorderCapability;
  /** What the recorder itself thinks it is doing, for the honesty check below. */
  readonly state: RecorderState;
  /**
   * Open the inputs for one meeting.
   *
   * The options are what the **person** asked for at the sheet, not what this
   * build can do: a recorder narrows the request to its own capability and
   * reports what it actually opened, rather than echoing the request back. All
   * four recorders that predate the shell ignore them, and do so by declaring
   * no parameter at all — which is why widening this cost nothing in four
   * files.
   */
  start(options?: CaptureOptions): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  /**
   * Stop capturing and release the device. Safe to call twice.
   *
   * **It does not wait for anything to be transcribed**, and that is the
   * contract rather than an implementation detail: it resolves when the
   * microphone is back and the audio is off the device, so a caller can end the
   * meeting — fold the `end`, leave the recording screen, stop the clock — at
   * the moment the person pressed End. `drain` is the other half.
   */
  stop(): Promise<void>;
  /**
   * Wait until everything captured has been transcribed and emitted.
   *
   * Called after `stop`, by a caller that has already ended the meeting. What
   * it buys is the end of the meeting reaching the note before the finalize
   * composes it, instead of arriving after the first sync — which is worth a
   * wait, but not a wait spent in front of a screen still claiming to record.
   *
   * Optional, because it is only meaningful to a recorder that sends audio
   * somewhere. `notesOnly` has nothing in flight, ever.
   */
  drain?(): Promise<void>;
  /**
   * Pieces of the meeting just stopped that the shell holds, or wrote down
   * itself. More than zero means the meeting is not empty.
   */
  heldPieces?(): number;
  /**
   * Ask for the call's own audio again, mid-meeting, and mix it in from here.
   *
   * Only a recorder whose share costs a picker has it (the browser's), and it
   * must be called from a press: the picker needs the press's activation.
   * Resolves `true` once the call's audio is in the recording, `false` when
   * it still is not (which the recorder has already reported).
   */
  shareSystemAudio?(): Promise<boolean>;
  /** Segments as they are produced. Returns an unsubscribe. */
  onSegment(listener: (segment: TranscriptSegment) => void): () => void;
  /**
   * Something went wrong *during* capture — the mic was taken by a phone call,
   * the permission was revoked mid-meeting, the transcriber gave up.
   *
   * A separate channel from a rejected `start()` because the person is in a
   * different situation: the meeting is already running and the typed notes
   * still matter. The controller turns this into a visible state, never into a
   * thrown recording.
   */
  onError(listener: (error: RecorderError) => void): () => void;
}

/**
 * What the person asked for when they pressed Start.
 *
 * One field today, and an object rather than a boolean so that the second one —
 * a chosen input, a language — is not a second positional argument threaded
 * through the controller and four recorders that do not read it.
 */
export interface CaptureOptions {
  /** The signed-out Home demo uses only the current tab. */
  visitor?: boolean;
  /** Wait for a live chunk's words to be stored before deleting its audio. */
  bindLocalQueue?(key: string): Promise<void>;
  persistTranscript?(chunkId?: string): Promise<void>;
  markCloud?(): Promise<void>;
  /**
   * The meeting this capture belongs to.
   *
   * Every recorder that captures audio mints its chunk ids from this —
   * `${sessionId}-${index}`, the same deterministic shape `desktop.ts` has
   * always required of the shell — so a segment's own id names the meeting it
   * belongs to, independently of whatever envelope carries it to a session.
   * That is what the gateway's `assertSegmentsAddressed` and this controller's
   * own `apply` (`foreignSegmentSessions`) check against: an id that named no
   * meeting was a guard those checks could not tell from a foreign one, which
   * is how a leaked recorder subscription once folded one meeting's words into
   * another's without either guard noticing.
   *
   * `notesOnlyRecorder` and `fakeRecorder` still ignore it — one records
   * nothing, and the other emits only the segments a test hands it — but
   * nothing that actually mints a chunk id may. It is the app's
   * `newMeetingId`, minted once by the controller.
   */
  sessionId: string;
  /** Record the machine's own audio too, wherever this build can. */
  systemAudio: boolean;
}

export interface RecorderError {
  /** Whether capture can continue. `false` means the session is notes-only from here. */
  recoverable: boolean;
  message: string;
  /**
   * A durable limitation of this session, separate from transient capture errors.
   *
   * `call-audio-missing`: the meeting is recording the microphone only because
   * the call's own audio was not shared, or stopped being shared. It is held
   * until a share succeeds, and drawn with a button that asks again.
   *
   * `call-audio-skipped`: this browser shared no sound the last
   * `STOP_ASKING_AFTER` times, so this meeting did not ask (`callAudioMemory`).
   * `call-audio-room`: the person chose to record the room, with no call.
   * Both are said quietly, with a link that asks for the call's audio after
   * all; neither is a fault.
   *
   * `capture-back`: the microphone returned after `message` said it was taken,
   * so that sentence is over.
   */
  kind?: "capture-back" | "background-unavailable" | "call-audio-missing" | "call-audio-skipped" | "call-audio-room";
}

// One production entry point for every device. Raw audio and transcriber
// injection stay private to capture/. The controller receives only text.
export { sdkRecorder as createRecorderFor } from "./sdkRecorder";
export { notesOnlyRecorder } from "./notesOnly";
export { fakeRecorder, fakeSegment, type FakeRecorder } from "./fake";
export { SEGMENT_MS } from "@context/recordings/chunks";
export { useMeetingPreview } from "./preview";
export { onRecorderLevel, onRecorderSplit, publishRecorderSplit, useAudioLevel, useSplitAudioLevel, type SplitLevel } from "./level";
export {
  STOP_ASKING_AFTER,
  askForCallAudioAgain,
  callAudioGivenUp,
  noteCallAudioShare,
  onCallAudioMemory,
  readCallAudioMemory,
  type CallAudioMemory,
} from "./callAudioMemory";
export { MAC_APP_URL, browserName, onMac, onPhoneOrTablet, type BrowserName } from "./browser";
export {
  cloudTranscriptionAllowed,
  onTranscriptionConsentChange,
  setTranscriptionClient,
  setTranscriptionConsent,
  allowTranscriptionHere,
  transcriptionWithdrawalConfirmed,
  withdrawTranscriptionHere,
  type ChunkTranscriber,
  type TranscribeChunkArgs,
} from "./transcriber";
/*
  The spool, as far as anything above `capture/` may see it: how much is
  waiting, a drain that hands back *words*, and the two ways a person can make
  it go away. The spool itself — which can read a chunk's bytes — stays behind
  this door with `setTranscriber`, for the same reason. `spool.ts` has the rest.
*/
export { setCaptureOffline } from "./connectivity";
export { onSpoolChange as onSpooledAudioChange } from "@context/recordings/spoolShared";
export {
  drainSpooledAudio,
  restoreSpooledAudio,
  forgetMeetingAudio,
  forgetSpooledAudio,
  moveSpooledAudio,
  spooledAudioCounts,
  type SpoolDrainDeps,
  type SpoolDrainReport,
  type SpooledAudioCounts,
} from "./spoolDrain";

export { canRecognizeOffline } from "./localSpeech";
