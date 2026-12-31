/** What a meeting's own page says about it: when and who, where its sound is, and what its summary waits for. */
import { Platform } from "react-native";
import type { DeviceView, LiveNotices, MeetingView } from "../../src/contract";
import { lengthWords, whenWords } from "./words";
import { RUNNING } from "./meetingRows";

export interface Sound {
  readonly waiting: number;
  readonly kept: number;
}

/** Names said before the rest are counted. */
const NAMED = 3;
const CALLS: Readonly<Record<string, string>> = {
  zoom: "Zoom", meet: "Google Meet", teams: "Teams", "slack-huddle": "Slack huddle", webex: "Webex", discord: "Discord", facetime: "FaceTime", phone: "Phone",
};

export const isRunning = (meeting: MeetingView): boolean => RUNNING.has(meeting.phase);

function peopleWords(names: readonly string[]): string {
  const known = names.map((name) => name.trim()).filter(Boolean);
  return known.length <= NAMED ? known.join(", ") : `${known.slice(0, NAMED).join(", ")} and ${known.length - NAMED} more`;
}

/** `Today, 10:02 AM`, `Yesterday, 4:30 PM`, `Tue, Dec 15, 10:02 AM`. */
function startedWords(iso: string, now: number): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const said = whenWords(iso, now);
  if (said.startsWith("Today")) return said;
  const day = said === "Yesterday" ? said : at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/** The quiet line under the title: when, how long, who. What is not known is left out, never guessed. */
export function factsOf(meeting: MeetingView, now: number): string {
  return [
    // A part picked back up began a minute ago; the meeting did not.
    meeting.continuing === null ? startedWords(meeting.startedAt, now) : "",
    isRunning(meeting) ? "" : lengthWords(meeting.recordedMs),
    peopleWords(meeting.people.filter((each) => !each.self).map((each) => each.name)),
    CALLS[meeting.source] ?? "",
  ].filter(Boolean).join(" · ");
}

const pieces = (count: number) => (count === 1 ? "1 piece" : `${count} pieces`);

/** Where the sound is while it records, when that is worth knowing. */
export function soundWhileRecording({ waiting }: Sound, offline: boolean, here: boolean): string | null {
  if (here) return waiting > 1 ? `Transcribing on this device · ${pieces(waiting)} waiting` : offline ? "Transcribing on this device" : null;
  // A browser that sends its sound away keeps none until some is waiting.
  if (offline && waiting === 0 && Platform.OS === "web") return null;
  if (offline) return `Offline — recording is saved on this device and will be transcribed when you're back online${waiting > 0 ? ` · ${pieces(waiting)} waiting` : ""}`;
  return waiting > 1 ? `Saved on this device · ${pieces(waiting)} of audio waiting to be transcribed` : null;
}

/** Whether its note, or that there will be none, is final. A meeting nothing was heard in yet may still have sound on its way to words. */
export const settled = (meeting: MeetingView): boolean => meeting.phase === "saved" || (meeting.phase === "empty" && meeting.outcome?.kind !== "nothing-captured");

/** Sound a meeting that is over still has here: what its note waits for, and what will never be in it. */
export function soundLeft(meeting: MeetingView, { waiting, kept }: Sound, offline: boolean): string | null {
  const done = settled(meeting);
  const lost = done ? kept : kept - waiting;
  const [is, it] = waiting === 1 ? ["is", "it is"] : ["are", "they are"];
  const coming = done || waiting === 0 ? "" : offline
    ? `Offline — ${pieces(waiting)} of this recording ${is} saved on this device and will be transcribed when you're back online. The note is written once ${it} in.`
    : `${pieces(waiting)} of this recording ${is} still being transcribed from this device. The note is written once ${it} in.`;
  const gone = lost > 0 ? `${pieces(lost)} of this recording could not be transcribed and ${lost === 1 ? "is" : "are"} kept on this device.` : "";
  return [coming, gone].filter(Boolean).join(" ") || null;
}

/** Whether End has been answered with a try at saving that gave up, and only a press will try again. */
export const gaveUp = (meeting: MeetingView): boolean => meeting.phase === "failed" && meeting.outcome?.kind !== "refused";

/** What the summary is waiting for, in the words that are true of it. */
export function summaryWaits(meeting: MeetingView, sound: Sound, offline: boolean): string {
  if (meeting.phase === "saved" || gaveUp(meeting)) return "No summary yet. Your own notes are below, as you typed them.";
  const left = soundLeft(meeting, sound, offline);
  if (left !== null) return left;
  if (offline) return "The summary is written when you are back online. Your notes are safe on this device.";
  return meeting.tried ? "The summary is written once the meeting is sent." : "Writing the summary…";
}

export interface Trouble {
  readonly id: string;
  readonly line: string;
  readonly warn: boolean;
}

/** What keeps the words from being written while it records: nothing in the ordinary case. */
export function troubleOf(meeting: MeetingView, sound: Sound, device: DeviceView, notices: LiveNotices): Trouble | null {
  const here = meeting.transcribedOn === "device";
  const line = device.capture.audio ? soundWhileRecording(sound, device.offline, here) : null;
  if (line !== null && notices.captureError === null) return { id: "meeting-audio-kept", line, warn: !here };
  // This meeting's own failure is newer and truer than what the device can do in general.
  if (notices.captureError !== null) return { id: "meeting-transcript-chip", line: notices.captureError, warn: true };
  if (!device.capture.audio) return { id: "meeting-transcript-chip", line: device.capture.unavailableReason ?? "Typed notes only.", warn: false };
  if (meeting.outcome !== null) return { id: "meeting-sync-chip", line: "This meeting is not reaching your workspace yet. It is kept on this device.", warn: true };
  return null;
}
