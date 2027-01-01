import { darkColors, darkMapColors, lightColors } from "../../design/tokens/colors";
import type { MeetingActivityPayload } from "../activityCore";

// The lock screen and the island appear together, outside the app's theme.
export const CARD = {
  paper: lightColors.surface,
  ink: lightColors.text,
  edge: lightColors.lineStrong,
  accent: lightColors.accent,
  waiting: lightColors.warn,
  islandInk: darkColors.text,
  islandEdge: darkMapColors.zoneLine,
  islandAccent: darkColors.accent,
  islandWaiting: darkColors.warn,
} as const;

export function plainWords(words: string, max = 80): string {
  if (max < 1) return "";
  const line = words.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  const letters = Array.from(line);
  const short = letters.length > max ? letters.slice(0, max - 1).join("") + "…" : line;
  return short.replace(/[\\*_\[\]`~<>]/g, "\\$&");
}

export function stillTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const two = (n: number) => String(n).padStart(2, "0");
  const prefix = minutes < 60 ? String(minutes) : `${Math.floor(minutes / 60)}:${two(minutes % 60)}`;
  return `${prefix}:${two(seconds % 60)}`;
}

export function clockStart({ phase, recordingSince, recordedMs }: MeetingActivityPayload) {
  return phase === "paused" || recordingSince === null ? null : recordingSince - recordedMs;
}

export function meetingLink(meetingId: string) {
  return `context://meetings/${encodeURIComponent(meetingId)}`;
}

export function resumeLink({ meetingId, controlToken }: MeetingActivityPayload) {
  return `${meetingLink(meetingId)}?activityAction=resume&controlToken=${encodeURIComponent(controlToken)}`;
}

export function controlName(action: "pause" | "end", token: string) {
  return `${action}:${token}`;
}

export function controlFrom(name: unknown): { action: "pause" | "end"; controlToken: string } | null {
  if (typeof name !== "string") return null;
  const match = /^(pause|end):([0-9a-fA-F]{64})$/.exec(name);
  if (!match) return null;
  return { action: match[1] === "pause" ? "pause" : "end", controlToken: match[2]! };
}
