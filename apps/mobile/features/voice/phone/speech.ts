/** Speaking a message in the phone app (SUPA-388): what it is handed, and what a recording is. */

/** One finished recording, held in memory only. */
export interface Spoken {
  base64: string;
  mimeType: string;
  durationMs: number;
}

/** The person's own yes, and the way from a recording to its words. Absent where there is no account to ask. */
export interface SpeechPort {
  /** Whether this account has said yes to having what it says typed. Rejects when that can't be read. */
  allowed: () => Promise<boolean>;
  /** Keeps the yes on the account. Rejects when it did not save; then, or once `gone` fires, a yes that lands late is taken back. */
  allow: (gone: AbortSignal) => Promise<void>;
  /** Once `gone` fires the recording must never leave the phone after it: the person has been told it wasn't typed. */
  toText: (spoken: Spoken, gone: AbortSignal) => Promise<string>;
}

/** Where one press stands: the phone is still opening the microphone, it is open, or what was said is being typed. */
export type PhoneNow = "opening" | "listening" | "typing";
/** What there is to say once a press is over and nothing failed: no words were in it, or it ran to the limit. */
export type PhoneNotice = "unheard" | "limit";

export type RecordingProblem = "denied" | "no-microphone";

/** The phone's microphone, one recording at a time. */
export interface PhoneRecorder {
  /** Null once it is recording, or why it isn't. `onLost`: something took the microphone. */
  start: (onLost: () => void) => Promise<RecordingProblem | null>;
  /** Ends it, gives the microphone back, deletes the phone's copy and hands over what was said. */
  finish: () => Promise<Spoken | null>;
  /** Ends it and deletes it unheard. */
  drop: () => Promise<void>;
}
