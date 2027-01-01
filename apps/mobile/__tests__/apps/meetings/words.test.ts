/**
 * What Meetings' screens say, as values (`packages/meetings/screens/logic`).
 *
 * SABOTAGE, each applied, run and reverted: not skipping a meeting already listed fails "one row"; keying without the
 * workspace fails "the same path in two workspaces"; sorting the other way fails "newest first"; ignoring what waits in
 * `soundLeft` fails "ended, with sound on its way".
 */
import { describe, expect, test } from "@jest/globals";
import { meetingRows, metMost, rowsKept } from "../../../../../packages/meetings/screens/logic/meetingRows";
import { soundLeft } from "../../../../../packages/meetings/screens/logic/pageWords";
import { clockWords, soundWhileRecording } from "../../../../../packages/meetings/screens/logic/recordingWords";
import { lengthWords, startWords, whenWords } from "../../../../../packages/meetings/screens/logic/words";
import { meetings } from "../../../features/meetings/controller";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import type { MeetingRecord } from "../../../features/meetings/record";
import { device, filed, listed, NOTE, NOW, over, record } from "./madeUp";

const MINUTE = 60_000;
const iso = (ago: number) => new Date(NOW - ago * MINUTE).toISOString();
/** A record as the screens are given it. */
const meetingView = (of: MeetingRecord) => {
  meetings.set(device([of]));
  return meetingsApp.state.meeting(of.session.id)!;
};
const view = (...of: Parameters<typeof record>) => meetingView(record(...of));

describe("the rows", () => {
  const note = listed("Crew meeting", 0, { workspaceId: "w1", slug: "@harbor", path: NOTE, people: ["Mara", "Jonah"], tasks: { open: 2, done: 1 } });

  test("one row for a meeting this device recorded and the server lists, with the note's words", () => {
    const rows = meetingRows([meetingView(filed({ title: "Untitled" }))], [note], NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Crew meeting", people: ["Mara", "Jonah"], left: "2 to do", note: { workspace: "harbor", path: NOTE } });
  });

  test("a meeting picked back up is one row, its newest part", () => {
    const part = view({ id: "mtg_2222222222222222222", state: "recording" }, { continues: { path: NOTE, meetingId: filed().session.id, offsetMs: 0, previousEndedAt: null, part: 2 } } as never);
    const rows = meetingRows([part, meetingView(filed())], [note], NOW);
    expect(rows.map((row) => row.recordingId)).toEqual(["mtg_2222222222222222222"]);
  });

  test("the same path in two workspaces is two meetings", () => {
    expect(meetingRows([meetingView(filed())], [note, { ...note, workspaceId: "w2", slug: "@yard" }], NOW)).toHaveLength(2);
  });

  test("newest first, whichever place they came from", () => {
    const middle = meetingView(filed({ title: "Middle", notePath: "meetings/m.md", startedAt: iso(20 * 60) }));
    expect(meetingRows([middle], [listed("Old", 4), listed("New", 0)], NOW).map((row) => row.title)).toEqual(["New", "Middle", "Old"]);
  });

  test("what is not filed says so in place of its to-dos", () => {
    const rows = [view({ state: "recording" }), meetingView(over("finalizing")), meetingView(over("failed"))].map((each) => meetingRows([each], [], NOW)[0]!);
    expect(rows.map((row) => [row.left, row.note])).toEqual([["Recording", null], ["Writing the summary…", null], ["Not saved yet", null]]);
    expect(rows[0]!.length).toBe("");
  });

  test("a person and some words together find one, and the names offered are the people met with most", () => {
    const rows = meetingRows([], [listed("Pricing sync", 1, { people: ["Mara", "Jonah"] }), listed("Budget", 2, { people: ["Ife"] }), listed("Hiring", 3, { people: ["Mara"] })], NOW);
    const titles = (person: string | null, words: string) => rowsKept(rows, person, words).map((row) => row.title);
    expect([titles("Mara", ""), titles("Mara", " pric "), titles("Ife", "pricing")]).toEqual([["Pricing sync", "Hiring"], ["Pricing sync"], []]);
    expect(metMost(rows, 2)).toEqual(["Mara", "Ife"]);
  });
});

describe("times", () => {
  test("the running clock pads from the right, and never runs backwards", () => {
    expect([0, 41 * MINUTE + 6_000, 64 * MINUTE + 5_000, -5_000].map(clockWords)).toEqual(["0:00", "41:06", "1:04:05", "0:00"]);
  });

  test("a length is prose", () => {
    expect([41, 64, 120].map((minutes) => lengthWords(minutes * MINUTE))).toEqual(["41 min", "1 h 04", "2 h 00"]);
  });

  test("a day is the reader's own, and nothing is said of a time that is not one", () => {
    const now = new Date(2026, 11, 27, 22, 30).getTime();
    const said = [new Date(2026, 11, 27, 13, 0).toISOString(), "2026-12-27", "2026-12-26", "2026-10-12", "2025-12-15", "not a date"].map((when) => whenWords(when, now, "en-US").replace(/\u202f/g, " "));
    expect(said).toEqual(["Today, 1:00 PM", "Today", "Yesterday", "Oct 12", "Dec 2025", ""]);
    expect(whenWords(new Date(2026, 11, 27, 19, 43).toISOString(), now, "en-GB")).toBe("Today, 19:43");
  });

  test("how far off a meeting is", () => {
    const from = (minutes: number) => startWords({ startsAt: iso(-minutes), endsAt: iso(-minutes - 30) }, NOW, "en-GB");
    expect([from(12), from(-1), from(125)]).toEqual(["In 12 min", "Now", "17:05"]);
  });
});

describe("where the sound is", () => {
  const sound = (waiting: number, kept = waiting) => ({ waiting, kept });

  test("while it records, offline, it says the sound is kept on the phone, word for word", () => {
    const offline = "Offline — recording is saved on this device and will be transcribed when you're back online";
    expect(soundWhileRecording(sound(4), true, false)).toBe(`${offline} · 4 pieces waiting`);
    expect([soundWhileRecording(sound(0), false, false), soundWhileRecording(sound(1), false, false)]).toEqual([null, null]);
    expect(soundWhileRecording(sound(3), false, true)).toBe("Transcribing on this device · 3 pieces waiting");
  });

  test("ended, with sound on its way, it says the note is waiting, and for what", () => {
    const ended = meetingView(over("finalizing"));
    expect(soundLeft(ended, sound(0), false)).toBeNull();
    expect(soundLeft(ended, sound(2), true)).toBe("Offline — 2 pieces of this recording are saved on this device and will be transcribed when you're back online. The note is written once they are in.");
    expect(soundLeft(ended, sound(1), false)).toBe("1 piece of this recording is still being transcribed from this device. The note is written once it is in.");
  });

  test("sound that will never be in the note is said to be on this device", () => {
    expect(soundLeft(meetingView(over("finalizing")), sound(1, 3), false)).toMatch(/2 pieces of this recording could not be transcribed and are kept on this device\.$/);
    expect(soundLeft(meetingView(filed()), sound(1), false)).toBe("1 piece of this recording could not be transcribed and is kept on this device.");
  });
});
