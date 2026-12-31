/** A running meeting in words: its clock, and where its sound is. Apart from the pages' words, for the pill loads as the host opens. */
import { Platform } from "react-native";

export interface Sound {
  readonly waiting: number;
  readonly kept: number;
}

/** The running clock: `41:06`, `1:02:11`. */
export function clockWords(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, String(total % 60).padStart(2, "0")];
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

export const pieces = (count: number) => (count === 1 ? "1 piece" : `${count} pieces`);

/** Where the sound is while it records, when that is worth knowing. */
export function soundWhileRecording({ waiting }: Sound, offline: boolean, here: boolean): string | null {
  if (here) return waiting > 1 ? `Transcribing on this device · ${pieces(waiting)} waiting` : offline ? "Transcribing on this device" : null;
  // A browser that sends its sound away keeps none until some is waiting.
  if (offline && waiting === 0 && Platform.OS === "web") return null;
  if (offline) return `Offline — recording is saved on this device and will be transcribed when you're back online${waiting > 0 ? ` · ${pieces(waiting)} waiting` : ""}`;
  return waiting > 1 ? `Saved on this device · ${pieces(waiting)} of audio waiting to be transcribed` : null;
}
