import type { Spoken } from "@context/recordings/phoneDictation";
export type { PhoneNotice, PhoneNow, PhoneRecorder, RecordingProblem, Spoken } from "@context/recordings/phoneDictation";

/** The person's own yes, and the way from a recording to its words. Absent where there is no account to ask. */
export interface SpeechPort {
  /** Whether this account has said yes to having what it says typed. Rejects when that can't be read. */
  allowed: () => Promise<boolean>;
  /** Keeps the yes on the account. Rejects when it did not save; then, or once `gone` fires, a yes that lands late is taken back. */
  allow: (gone: AbortSignal) => Promise<void>;
  /** Once `gone` fires the recording must never leave the phone after it: the person has been told it wasn't typed. */
  toText: (spoken: Spoken, gone: AbortSignal) => Promise<string>;
}
