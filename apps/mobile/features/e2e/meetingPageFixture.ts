import { useEffect, useState } from "react";
import { notesOnlyRecorder } from "../meetings/capture";
import { meetings } from "../meetings/controller";
import { fakeGateway } from "../meetings/fakeGateway";
import { renderMeetingNote } from "../meetings/note";
import { PROTOCOL_VERSION } from "../meetings/protocol";
import type { MeetingRecord } from "../meetings/record";
import { continuationFromNote, destinationForNote } from "../meetings/resume";
import { setScheduledMeetings } from "../meetings/scheduled";
import { seedSession } from "../meetings/session";
import { memoryStore } from "../offline/memory";

/**
 * The made-up meetings behind `?screen=phone-shell&rec=…`: the approved mock's
 * own crew and words. Nothing here opens a microphone or reaches a server.
 */
export const MEETING_NOTE = "meetings/2026-12-27-tuesday-crew-meeting.md";
const CONTEXT = "harbor-crew";
const MINUTE = 60_000;

const NOTES = "- Yard can take us January 11\n- Ask Jonah about the paint price\n- Survey first, then the deck";
const SAID = [
  { speaker: "Mara", at: 4, text: "The yard called. They can take the boat the week of January 11." },
  { speaker: "Jonah", at: 19, text: "Then the survey has to happen first, before we order any paint." },
];

/** Two minutes past ten, or forty minutes ago where that has not come yet. */
const tenAm = () => new Date(Math.min(new Date().setHours(10, 2, 0, 0), Date.now() - 40 * MINUTE)).toISOString();

/** The note the meeting became. */
export function meetingNote(): string {
  const startedAt = tenAm();
  return renderMeetingNote({
    ...seedSession({ id: "mtg_7k2m9p4q8r3s6t1v5wxy", version: PROTOCOL_VERSION, title: "Tuesday crew meeting", startedAt, source: { kind: "in-person" }, device: { platform: "web" }, transcription: "on-device" }),
    state: "complete",
    endedAt: new Date(Date.parse(startedAt) + 32 * MINUTE).toISOString(),
    recordedMs: 32 * MINUTE,
    attendees: [{ name: "Mara" }, { name: "Jonah" }],
    notes: NOTES,
    transcript: SAID.map((line, i) => ({ id: `s${i}`, startMs: line.at * 1000, endMs: (line.at + 8) * 1000, text: line.text, speaker: line.speaker, channel: "mic" as const, confidence: null })),
    enhanced: "The boat goes to the yard the week of January 11. The survey happens first, and paint is ordered once it shows what the hull needs.\n\n## Action items\n\n- [ ] Jonah books the survey for Tuesday\n- [ ] Mara confirms the week with the yard",
  });
}

const MEETINGS: readonly [title: string, days: number, minutes: number, people: readonly string[], open: number][] = [
  ["Tuesday crew meeting", 0, 32, ["Mara", "Jonah"], 2],
  ["Yard call about January", 1, 18, ["Mara"], 1],
  ["Open day planning", 2, 45, ["Jonah", "Ife"], 0],
  ["Budget for the refit", 5, 27, ["Ife", "Mara"], 3],
  ["Boat rota for the winter", 9, 14, ["Jonah"], 0],
  ["Insurance renewal", 16, 22, ["Ife"], 0],
];

/** What the server's list of notes answers: the meetings of the mock's table. */
export const meetingRows = () => ({
  available: true,
  missing: [],
  cursor: null,
  notes: MEETINGS.map(([title, days, minutes, people, open]) => {
    const started = new Date(Date.parse(tenAm()) - days * 24 * 60 * MINUTE).toISOString();
    return {
      path: `meetings/${title}.md`,
      updatedAt: Date.parse(started),
      props: JSON.stringify({ heading: title, tasks: { open, done: 1 }, properties: { type: "meeting", started, duration: `${minutes}m`, attendees: people } }),
    };
  }),
});

export type Recording = "new" | "live" | "paused" | "ended" | "resumed" | "failed" | "idle" | "done";
const RECORDINGS: readonly Recording[] = ["new", "live", "paused", "ended", "resumed", "failed", "idle", "done"];
export const recordingFrom = (value: string | undefined): Recording | null => RECORDINGS.find((each) => each === value) ?? null;

/** Set this device's recorder going the way `rec` says; answers the meeting's id once it is. */
export function useMadeUpRecording(rec: Recording | null): { ready: boolean; id: string | null } {
  const [state, setState] = useState<{ ready: boolean; id: string | null }>({ ready: rec === null, id: null });
  useEffect(() => {
    if (rec === null) return undefined;
    let current = true;
    void (async () => {
      meetings.reset();
      const heard = { audio: true, systemAudio: true, systemAudioNeedsPicker: false, transcribesAt: "device" as const, unavailableReason: null };
      const recorder = Object.defineProperty(notesOnlyRecorder("web"), "capability", { value: heard });
      // Durable, so nothing adds the private-browsing warning a signed-in browser would not show.
      await meetings.configure({ workspaceId: CONTEXT, store: { ...memoryStore(), durable: true }, gateway: fakeGateway({ notePathFor: () => MEETING_NOTE }), recorder, device: { platform: "web" }, persistDebounceMs: 0 });
      const found = rec === "resumed" ? continuationFromNote(MEETING_NOTE, meetingNote()) : null;
      const id =
        rec === "idle"
          ? null
          : found !== null
            ? await meetings.continueMeeting({ continues: found.continues, title: found.title, destination: destinationForNote(CONTEXT, MEETING_NOTE) })
            : await meetings.start({ title: rec === "new" ? "Untitled meeting" : "Tuesday crew meeting", destination: destinationForNote(CONTEXT, MEETING_NOTE) });
      if (rec === "paused") await meetings.pause();
      if (id !== null && rec !== "new") {
        const { snapshot } = meetings;
        const over = rec === "ended" || rec === "failed" || rec === "done";
        const ran = over ? 32 * MINUTE : 18 * MINUTE + 32_000;
        const touched = (record: MeetingRecord): MeetingRecord =>
          rec === "resumed"
            ? record
            : {
                ...record,
                session: {
                  ...record.session,
                  startedAt: rec === "done" ? new Date(Date.now() - 34 * MINUTE).toISOString() : tenAm(),
                  notes: NOTES,
                  recordedMs: ran,
                  attendees: [{ name: "Mara" }, { name: "Jonah" }],
                  transcript: SAID.map((line, i) => ({ id: `s${i}`, startMs: line.at * 1000, endMs: (line.at + 8) * 1000, text: line.text, speaker: line.speaker, channel: "mic" as const, confidence: null })),
                  ...(rec === "done" ? { state: "complete" as const, notePath: MEETING_NOTE, endedAt: new Date(Date.now() - 2 * MINUTE).toISOString() } : over ? { state: rec === "failed" ? ("failed" as const) : ("finalizing" as const), endedAt: new Date(Date.parse(tenAm()) + ran).toISOString() } : {}),
                },
                ...(over ? { runningSince: null } : {}),
              };
        const records = snapshot.records.map(touched);
        meetings.set({ ...snapshot, records, live: over ? null : (records.find((each) => each.session.id === id) ?? null) });
      }
      if (globalThis.location?.search.includes("next=1")) {
        const at = (m: number) => new Date(Date.now() + m * MINUTE).toISOString();
        const people = (n: number) => ["Ada", "Mara", "Jonah", "Ife", "Lin"].slice(0, n).map((name) => ({ name, email: `${name.toLowerCase()}@example.test`, via: "calendar" as const }));
        const meet = (id: string, title: string, m: number, n: number, conferenceUrl: string) => ({ id, title, startsAt: at(m), endsAt: at(m + 30), attendees: people(n), conferenceUrl });
        setScheduledMeetings({ status: "ready", reconnect: [], meetings: [
          meet("n1", "Harbor leadership weekly with the board", 1, 4, "https://meet.google.com/abc-defg-hij"),
          meet("n2", "Onboarding with Zay", 35, 2, "https://acme.zoom.us/j/123"),
          meet("n3", "Design review: the slip and the winch", 65, 4, "https://meet.google.com/xyz-abcd-efg"),
          meet("n4", "Yard follow-up", 70, 2, "https://acme.zoom.us/j/456"),
          meet("n5", "Open day check-in", 75, 3, "https://acme.zoom.us/j/789"),
        ] } as never);
      }
      if (current) setState({ ready: true, id });
    })();
    return () => {
      current = false;
      meetings.reset();
    };
  }, [rec]);
  return state;
}
