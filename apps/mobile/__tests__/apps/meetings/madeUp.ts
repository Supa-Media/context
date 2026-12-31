/**
 * Made-up meetings, and the ways this device can be holding them. Every screen of Meetings reads the one snapshot
 * these are put in, so a page rebuilt inside the app can be handed the same meeting as the page it replaces (SUPA-543).
 */
import type { PastMeeting } from "../../../features/meetings/pastMeetings";
import type { CalendarEvent } from "../../../features/meetings/protocol";
import type { MeetingRecord } from "../../../features/meetings/record";
import type { MeetingsSnapshot } from "../../../features/meetings/controller";
import { emptyAck, metadataFingerprint } from "../../../features/meetings/record";
import { UNCONFIGURED } from "../../../features/meetings/controller/types";
import { seedSession } from "../../../features/meetings/session";

/** A Tuesday afternoon, in whatever zone the test runs in. */
export const NOW = new Date(2026, 11, 29, 15, 0).getTime();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const at = (ms: number) => new Date(ms).toISOString();

export const ID = "mtg_7k2m9p4q8r3s6t1v5wxy";
export const NOTE = "meetings/2026-12/2026-12-29-crew-meeting.md";
export const FROM = [{ id: "w1", slug: "harbor" }] as const;

export const said = (n: number) => ({ id: `s${n}`, startMs: n * 5_000, endMs: n * 5_000 + 4_000, text: `Line ${n} of what was said.`, speaker: n % 2 ? "Mara" : "Jonah", channel: "mic" as const, confidence: null });

type Session = MeetingRecord["session"];

/** One meeting this device recorded, eighteen minutes in unless told otherwise. */
export function record(session: Partial<Session> = {}, more: Partial<MeetingRecord> = {}): MeetingRecord {
  const whole: Session = {
    ...seedSession({ id: ID, version: 1, title: "Crew meeting", startedAt: at(NOW - 18 * MINUTE), source: { kind: "in-person" }, device: { platform: "web" }, transcription: "on-device" }),
    recordedMs: 18 * MINUTE,
    attendees: [{ name: "Mara" }, { name: "Jonah" }],
    notes: "- Ask about the paint price",
    transcript: [said(1), said(2)],
    ...session,
  } as Session;
  return {
    version: 1,
    workspaceId: "w1",
    session: whole,
    acked: emptyAck(),
    destination: { kind: "personalInbox", contextSlug: "harbor", folder: "meetings" },
    runningSince: null,
    updatedAt: 0,
    attempts: 0,
    ...more,
  } as MeetingRecord;
}

/** The same meeting once it is over. */
export const over = (state: Session["state"], session: Partial<Session> = {}, more: Partial<MeetingRecord> = {}) => record({ state, endedAt: at(NOW - MINUTE), ...session }, more);

/** Over, in its note, and nothing left to send. */
export function filed(session: Partial<Session> = {}, more: Partial<MeetingRecord> = {}): MeetingRecord {
  const done = over("complete", { notePath: NOTE, enhanced: "The boat goes to the yard in January.", ...session }, more);
  return { ...done, acked: { metadata: metadataFingerprint(done.session), segmentIds: done.session.transcript.map((each) => each.id), notes: done.session.notes, finalized: true } };
}

const HEARS = { audio: true, systemAudio: true, systemAudioNeedsPicker: false, transcribesAt: "device", unavailableReason: null } as const;
export const VOICE_ONLY = { ...HEARS, systemAudio: false } as const;
export const ASKS_TO_SHARE = { ...HEARS, systemAudioNeedsPicker: true } as const;
export const NO_MICROPHONE = { ...HEARS, audio: false, systemAudio: false, transcribesAt: "nowhere", unavailableReason: "This device can't record. Typed notes only." } as const;

/** What the screens read, with `records` on the device; the first one still running is the live one. */
export function device(records: readonly MeetingRecord[] = [], more: Partial<MeetingsSnapshot> = {}): MeetingsSnapshot {
  const live = records.find((each) => each.session.state === "recording" || each.session.state === "paused") ?? null;
  return { ...UNCONFIGURED, workspaceId: "w1", status: "ready", durable: true, canContinue: true, capture: HEARS, records: [...records], live, ...more };
}

/** This device, where sound would be written down in the cloud and nobody has said yes to that. */
export const CLOUD = { ...HEARS, transcribesAt: "cloud" } as const;

/** A meeting note the server lists. */
export const listed = (title: string, days: number, more: Partial<PastMeeting> = {}): PastMeeting => ({
  workspaceId: "w1", slug: "harbor", path: `meetings/${title}.md`, title, when: at(NOW - days * DAY), duration: "32m", folder: "meetings", people: ["Mara"], tasks: { open: 2, done: 1 }, ...more,
});

/** A meeting on today's calendar, `minutes` from now. */
export const planned = (id: string, title: string, minutes: number, conferenceUrl: string | null = "https://meet.google.com/abc-defg-hij"): CalendarEvent => ({
  id, title, startsAt: at(NOW + minutes * MINUTE), endsAt: at(NOW + (minutes + 30) * MINUTE),
  attendees: [{ name: "Ada", email: "ada@example.test", via: "calendar" }, { name: "Mara", email: "mara@example.test", via: "calendar" }],
  ...(conferenceUrl === null ? {} : { conferenceUrl }),
});
