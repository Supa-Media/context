/** Dictation in a message or a quoted reply. */
import type { ReactNode } from "react";

export type DictationFailure = "denied" | "no-microphone" | "unreachable" | "offline" | "unsupported";
export type PhoneNotice = "unheard" | "limit";
export interface PhoneSpeech {
  now: "opening" | "listening" | "typing" | null;
  notice: PhoneNotice | null;
  unread: boolean;
  announce: (line: string) => void;
  hush: () => void;
  sheet: ReactNode;
}

export function useComposerDictation(input: {
  getText: () => string;
  setText: (update: (draft: string) => string) => void;
}): {
  available: boolean;
  phone: PhoneSpeech | null;
  live: boolean;
  interim: string;
  error: string | null;
  failure: DictationFailure | null;
  toggle(): void;
  close(): void;
  dismiss(): void;
  settleBeforeSend(send: () => void): boolean;
};

/** Mail carries the account's dictation service from the live page to the message box. */
export interface SpeechPort {
  allowed(): Promise<boolean>;
  allow(gone: AbortSignal): Promise<void>;
  toText(recording: { base64: string; mimeType: string; durationMs: number }, gone: AbortSignal): Promise<string>;
}
export function useLiveSpeech(): SpeechPort | null;
export const SpeechContext: { Provider(props: { value: SpeechPort | null; children: ReactNode }): ReactNode };
