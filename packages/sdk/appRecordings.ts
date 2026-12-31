/**
 * Recording, as one app is offered it.
 *
 * The host makes one `AppRecordings` for an app and hands it over, so the app's name comes from the host and never from
 * a caller. Wherever a recording is named, only the app's own can be: another app's id, or a dictation, answers as if it
 * did not exist. An app gets words, counts, loudness and yes or no. It never gets audio, a clip, a token, who else has
 * the microphone, or which words the person agreed to.
 */
import type { ReactElement } from "react";
import type { RecorderState } from "@context/recordings/recorder";

/** One stretch of speech, in milliseconds from the start of the recording. The same id replaces the same row. */
export interface SpokenSegment {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
  channel: "mic" | "system" | "mixed";
  confidence: number | null;
}

/** Where the words are made. */
export type TranscribesAt = "device" | "cloud" | "nowhere";

/** What the device is doing, apart from where the app's own note has got to. */
export type { RecorderState };

/** What this device can do. Asked at run time, never guessed from the platform. */
export interface RecorderCapability {
  /** Whether it can record at all. */
  audio: boolean;
  /** Whether it can hear the machine's own sound, the far side of a call on headphones, as well as the microphone. */
  systemAudio: boolean;
  /** Whether that costs the person a picker each time, as it does in a browser. Say so before asking. */
  systemAudioNeedsPicker: boolean;
  transcribesAt: TranscribesAt;
  /** Why not, in words somebody can read, when `audio` is false. */
  unavailableReason: string | null;
}

/** What the person asked for when they pressed Start. The recorder narrows it to what this device can do. */
export interface CaptureOptions {
  /** This recording's own id. Every row of words starts with it, so words can't land in another recording. */
  sessionId: string;
  /** Record the machine's own sound too, where that can be done. */
  systemAudio: boolean;
  /** The signed-out demo uses only the current tab. */
  visitor?: boolean;
  /** Keep the handle of the computer's own queue, before the microphone opens. */
  bindLocalQueue?(key: string): Promise<void>;
  /** Store the words received so far. Resolve only once they are, because the audio is deleted next. */
  persistTranscript?(clipId?: string): Promise<void>;
  /** Record that this recording is about to use the cloud. */
  markCloud?(): Promise<void>;
}

/** Trouble while recording. What was recorded before it is safe. */
export interface RecorderError {
  /** Whether recording goes on. `false` means only typed notes from here. */
  recoverable: boolean;
  message: string;
  /**
   * `call-audio-missing`: only the microphone is recorded, because the call's sound was not shared. Offer to ask again.
   * `call-audio-skipped`: this browser shared no sound the last few times, so it was not asked. Not a fault.
   * `call-audio-room`: the person chose to record the room. Not a fault.
   * `capture-back`: what this message said is over. The microphone returned, or the words are coming again.
   * `background-unavailable`: recording stops when the app leaves the screen.
   */
  kind?: "capture-back" | "background-unavailable" | "call-audio-missing" | "call-audio-skipped" | "call-audio-room";
}

export interface AppRecorder {
  /** Whether the app must have stored its own record before this starts. */
  readonly requiresDurableStore?: boolean;
  readonly capability: RecorderCapability;
  readonly state: RecorderState;
  start(options?: CaptureOptions): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  /** Stop and give the microphone back. Safe twice. It does not wait for words: `drain` does. */
  stop(): Promise<void>;
  /** After `stop`, wait until everything recorded has become words. */
  drain?(): Promise<void>;
  /** Pieces of the recording just stopped that are kept. More than zero means it is not empty. */
  heldPieces?(): number;
  /** Ask for the call's own sound again. Call it from a press, which the picker needs. */
  shareSystemAudio?(): Promise<boolean>;
  /** Let go of what the signed-out demo recorded in this tab. */
  forgetVisitorAudio?(id: string): Promise<void>;
  onSegment(listener: (segment: SpokenSegment) => void): () => void;
  onError(listener: (error: RecorderError) => void): () => void;
}

/** What one recording still has on this device. */
export type UnsentCount = Readonly<{ kept: number; waiting: number }>;

/** How the words of audio that waited reach the app's own note. */
export type UnsentDelivery = Readonly<{
  /** The recorder in use, for the signed-out demo, whose audio is in this tab only. */
  recorder?: AppRecorder;
  /** Whether the app can take words for this recording right now. */
  owns(recordingId: string): boolean;
  /** Write the words down. Resolve only once they are stored, because the audio is deleted next. */
  deliver(recordingId: string, segments: SpokenSegment[], clipId: string): Promise<void>;
  /** Whether this clip's words were already stored, so it is let go without being heard twice. */
  saved?(recordingId: string, clipId: string): boolean;
  /** Whether the session this began under is still the one signed in. */
  mine(): boolean;
  /** Record that this recording is about to use the cloud. */
  markCloud?(recordingId: string): Promise<void>;
}>;
export type UnsentReport = Readonly<{ sent: number; stoppedEarly: boolean; retryAfterMs: number | null }>;

/** How loud the person and the call are, 0 to 1. `null` is not measured. */
export type Loudness = Readonly<{ you: number | null; call: number | null }>;

export type AppRecordings = Readonly<{
  /** A recorder for one workspace. `visitor` is the signed-out demo, which keeps nothing past the tab. */
  recorder(workspaceId: string, visitor?: string): Promise<AppRecorder>;

  /** Audio kept on this device because its words are not stored yet. */
  unsent: Readonly<{
    counts(recorder?: AppRecorder): Record<string, UnsentCount>;
    onChange(listener: () => void): () => void;
    /** Find what an app stopped part way left behind. `elsewhere` is still being recorded in another tab. */
    restore(elsewhere: ReadonlySet<string>): Promise<void>;
    send(delivery: UnsentDelivery): Promise<UnsentReport>;
    /** Whether this device can turn waiting audio into words with no network. */
    worksOffline(): boolean;
    /** Delete a recording's audio for good. Only for a discard the person has already confirmed. */
    forget(recordingId: string, because: "the person confirmed the discard"): Promise<void>;
  }>;

  /** Whether audio may leave the device. The question and its answer are Context's. */
  consent: Readonly<{
    allowed(): boolean;
    onChange(listener: () => void): () => void;
    /** Whether recording with this recorder would need a yes the person has not given. */
    needed(capability: RecorderCapability): boolean;
    /** Runs `then` at once, or after Context's question is answered either way. Draw `question` where the app is. */
    useConsent(options: Readonly<{ capability: RecorderCapability; visitor?: boolean }>): Readonly<{
      ask(then: () => void): void;
      question: ReactElement | null;
    }>;
  }>;

  /** For drawing a recording in progress. */
  live: Readonly<{
    useLevel(live: boolean): number | null;
    useLoudness(live: boolean): Loudness | null;
    onLoudness(listener: (now: Loudness | null) => void): () => void;
    /** The words being heard now. They are never saved from here. */
    usePreview(recordingId: string): string;
    /** The same words, for a screen that reads them itself. */
    preview: Readonly<{ subscribe(listener: () => void): () => void; words(recordingId: string): string }>;
  }>;

  /** The far side of a call, in a browser that asks the person to share it. */
  callAudio: Readonly<{
    /** Whether to explain the picker first: sharing never worked here yet, and this browser is still asked. */
    explainFirst(): boolean;
  }>;

  /** Which recordings another tab of this browser is making. */
  tabs: Readonly<{
    hold(recordingId: string): void;
    release(recordingId: string): void;
    /** `known` is answered back when this browser can't say. */
    elsewhere(known?: readonly string[]): Promise<ReadonlySet<string>>;
  }>;

  /** Say that this app has the microphone, so dictation waits. */
  microphone: Readonly<{ busy(inUse: boolean): void }>;
}>;
