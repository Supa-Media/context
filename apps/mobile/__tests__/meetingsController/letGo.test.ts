import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { roomWasRefused } from "../../features/meetings/controller/letGo";
import { meetingKey } from "../../features/meetings/keys";
import type { MeetingRecord } from "../../features/meetings/record";
import { mayLetGo, PROTOCOL_VERSION } from "../../features/meetings/protocol";
import { recordings } from "../../features/meetings/recordings";
import { renderMeetingNote } from "../../features/meetings/note";
import { createNoteSplicer } from "../../features/meetings/noteSplice";
import { seedSession } from "../../features/meetings/session";
import { quiet, world, type World } from "./stopWorld";

/**
 * A BROWSER LETS A FINISHED MEETING GO, AND ONLY A FINISHED ONE (Dev2, 2026-12-31).
 *
 * Its own record goes once its note was read back. The note is never written, and any doubt keeps the record.
 *
 * Sabotage, each applied, run and reverted: the age, the note, its check, the refusal, the hand over, the queue, the later
 * part, the note's words, the sound, the other tab and the stored record not asked, and asked only before the note was
 * read, each fail their own.
 */

const DAY = 24 * 60 * 60_000;
const OTHER = "mtg_74v6vxc7y0dadgmkqeps";
let here: World;
let full = false;
beforeEach(() => {
  full = false;
  // This process has no Web Locks. A browser that can't say keeps every meeting ("a browser that can't say" below).
  jest.spyOn(recordings.tabs, "elsewhere").mockResolvedValue(new Set());
  here = world({ full: () => full });
});
afterEach(() => {
  here.close();
  jest.restoreAllMocks();
});

/** A meeting recorded, ended and filed, its note checked by the next opening, and the app closed `days` ago. */
async function finished(days = 8, title = "Planning"): Promise<string> {
  const { controller, recorder, configured, online } = here.launch();
  await configured;
  online(true);
  const id = await controller.start({ title });
  recorder.emit(fakeSegment(`${id}-mic-0-s000`, 0, "every word"));
  recorder.emit(fakeSegment(`${id}-mic-0-s001`, 3_000, "the last of it"));
  here.pass(20_000);
  await quiet();
  await controller.end();
  await quiet();
  controller.reset();
  const again = here.launch();
  await again.configured;
  await quiet();
  again.controller.reset();
  expect(stored(id)).toMatchObject({ noteChecked: true, session: { state: "complete" } });
  here.pass(days * DAY);
  return id;
}
const key = (id: string) => meetingKey("ws-1", id);
const stored = (id: string): MeetingRecord | null => JSON.parse(here.device.get(key(id)) ?? "null") as MeetingRecord | null;
const edit = (id: string, more: object, session: object = {}) => {
  const record = stored(id)!;
  here.device.set(key(id), JSON.stringify({ ...record, ...more, session: { ...record.session, ...session } }));
};
const inNote = (change: (text: string) => string) => {
  const [path, note] = [...here.notes][0]!;
  here.notes.set(path, { ...note, text: change(note.text) });
};
const open = async () => {
  const app = here.launch();
  await app.configured;
  await quiet();
  return app;
};
const notes = () => JSON.stringify([...here.notes]);

test("a week after it ended it leaves the browser, and its note is as it was", async () => {
  const id = await finished();
  const before = notes();
  const { controller, steps } = await open();
  expect(stored(id)).toBeNull();
  expect(controller.find(id)).toBeUndefined();
  expect(notes()).toBe(before);
  expect(steps).toEqual(["look at note", "forget on device"]);
  expect((await open()).controller.getSnapshot().records).toEqual([]);
});

test("not before, and sooner only in a browser that is nearly full, a day at the least", async () => {
  const id = await finished(6);
  await open();
  expect(stored(id)).not.toBeNull();
  full = true;
  await open();
  expect(stored(id)).toBeNull();
  const fresh = await finished(0.9);
  await open();
  expect(stored(fresh)).not.toBeNull();
});

test("a note nobody has checked, and a meeting with nothing in it, are not let go", async () => {
  const record = stored(await finished())!;
  const may = (each: MeetingRecord) => mayLetGo(each, [each], Date.parse(each.session.endedAt!) + 8 * DAY, false);
  expect(may(record)).toBe(true);
  expect(may({ ...record, noteChecked: undefined })).toBe(false);
  expect(may({ ...record, discarding: true })).toBe(false);
  expect(may({ ...record, session: { ...record.session, state: "empty" } })).toBe(false);
  expect(may({ ...record, session: { ...record.session, notePath: null } })).toBe(false);
});

test("the oldest goes first", async () => {
  const older = await finished(1, "Older");
  const newer = await finished(8, "Newer");
  const gone: string[] = [];
  const remove = here.device.delete.bind(here.device);
  jest.spyOn(here.device, "delete").mockImplementation((each) => (gone.push(each), remove(each)));
  await open();
  expect(gone).toEqual([key(older), key(newer)]);
});

test("a phone and the desktop app keep theirs", async () => {
  here = world();
  const id = await finished(400);
  await open();
  expect(stored(id)).not.toBeNull();
});

describe("any one of these keeps it", () => {
  const words = { id: "s-9", startMs: 0, endMs: 1, text: "only here", speaker: null, channel: "mic", confidence: null };
  const rows: [string, (id: string) => void][] = [
    ["not finished", (id) => edit(id, {}, { state: "failed", failureReason: "no" })],
    ["refused", (id) => edit(id, { rejection: { code: "invalid", message: "no", noticedAt: 0 } })],
    ["handed to the desktop app", (id) => edit(id, { handedOver: true })],
    ["in the desktop app's queue", (id) => edit(id, { localQueue: `rec_${"a".repeat(32)}` })],
    ["words left out of the note", (id) => edit(id, { leftOver: ["s-1"] })],
    ["words not sent", (id) => edit(id, {}, { transcript: [...stored(id)!.session.transcript, words] })],
    ["notes typed after the note was written", (id) => edit(id, {}, { notes: "typed late" })],
    ["a later part of another", (id) => edit(id, { continues: { path: "meetings/a.md", meetingId: OTHER, offsetMs: 0, previousEndedAt: null, part: 2 } })],
    ["a moment flagged", (id) => edit(id, {}, { flags: [{ id: "f", at: 1, label: "here" }] })],
    ["no time it ended", (id) => edit(id, {}, { endedAt: null })],
    ["the note in the trash", () => here.notes.clear()],
    ["another meeting's note there", (id) => {
      const [path, note] = [...here.notes][0]!;
      here.notes.set(path, { ...note, text: note.text.replaceAll(id, OTHER) });
    }],
    ["the last words not in the note, though it was checked", () => inNote((text) => text.replace(" the last of it", ""))],
    ["the first words not in the note, though it was checked", () => inNote((text) => text.replace("every word ", ""))],
    ["the last words only in a part added after", () => inNote((text) => `${text.replace(" the last of it", "")}\n_Resumed 10:00_\n\n**[10:00] Speaker** — the last of it\n`)],
    ["a record nobody can read beside it", () => void here.device.set(key(OTHER), "{")],
    ["a later part still being saved", (id) => {
      const part = stored(id)!;
      here.device.set(key(OTHER), JSON.stringify({
        ...part, rejection: { code: "invalid", message: "no", noticedAt: 0 },
        continues: { path: part.session.notePath, meetingId: id, offsetMs: 20_000, previousEndedAt: part.session.endedAt, part: 2 },
        session: { ...part.session, id: OTHER, state: "finalizing", notePath: null, transcript: [] },
      }));
    }],
    ["sound of it kept", (id) => void here.spool.keep({ meetingId: id, index: 7, offsetMs: 0, durationMs: 1 }, { kind: "bytes", bytes: Uint8Array.of(1), mimeType: "audio/wav" }, 0)],
    ["a recorder that can't say", () => void jest.spyOn(recordings.unsent, "restore").mockRejectedValue(new Error("no"))],
    ["another tab that has it", (id) => void jest.spyOn(recordings.tabs, "elsewhere").mockImplementation(async (known) => new Set(known === undefined ? [] : [id]))],
  ];
  test.each(rows)("%s", async (_why, change) => {
    const id = await finished();
    change(id);
    const sound = jest.spyOn(recordings.unsent, "send").mockResolvedValue({ sent: 0, stoppedEarly: false, retryAfterMs: null });
    await open();
    expect(stored(id)).not.toBeNull();
    sound.mockRestore();
  });
});

describe("what changed while the note was being read keeps it", () => {
  /** Runs `change` between the note's answer and what follows it. */
  const during = async (id: string, change: () => void) => {
    const get = here.notes.get.bind(here.notes);
    jest.spyOn(here.notes, "get").mockImplementation((path) => (change(), get(path)));
    await open();
    expect(here.notes.get).toHaveBeenCalled();
    expect(stored(id)).not.toBeNull();
  };
  test("its record, by another tab", async () => {
    const id = await finished();
    await during(id, () => edit(id, {}, { title: "Renamed in another tab" }));
    expect(stored(id)!.session.title).toBe("Renamed in another tab");
  });
  test("words another tab added before the note was asked", async () => {
    const id = await finished();
    const late = { ...stored(id)!.session.transcript[0]!, id: `${id}-mic-9-s000`, startMs: 9_000, endMs: 9_500, text: "heard late" };
    let once = false;
    jest.spyOn(recordings.tabs, "elsewhere").mockImplementation(async () => {
      if (!once) edit(id, {}, { transcript: [...stored(id)!.session.transcript, late] });
      once = true;
      return new Set();
    });
    await open();
    expect(stored(id)!.session.transcript).toContainEqual(late);
  });
  test("another tab took it up", async () => {
    const id = await finished();
    let taken = false;
    jest.spyOn(recordings.tabs, "elsewhere").mockImplementation(async () => new Set(taken ? [id] : []));
    await during(id, () => void (taken = true));
  });
  test("a clip of it turned up", async () => {
    const id = await finished();
    jest.spyOn(recordings.unsent, "send").mockResolvedValue({ sent: 0, stoppedEarly: false, retryAfterMs: null });
    await during(id, () => void here.spool.keep({ meetingId: id, index: 7, offsetMs: 0, durationMs: 1 }, { kind: "bytes", bytes: Uint8Array.of(1), mimeType: "audio/wav" }, 0));
  });
});

test("a browser that can't say what its other tabs have keeps it", async () => {
  const id = await finished();
  jest.mocked(recordings.tabs.elsewhere).mockRestore();
  await open();
  expect(stored(id)).not.toBeNull();
});

test("offline, or signed out while the note was read, it stays", async () => {
  const id = await finished();
  const first = here.launch();
  first.controller.setOffline(true);
  await first.configured;
  await quiet();
  expect(stored(id)).not.toBeNull();
  const get = here.notes.get.bind(here.notes);
  const second = here.launch();
  jest.spyOn(here.notes, "get").mockImplementation((path) => (second.controller.reset(), get(path)));
  await second.configured;
  await quiet();
  expect(stored(id)).not.toBeNull();
});

test("stopped at any step, the note is untouched, there is no second one, and the next opening finishes", async () => {
  const count = async () => (await finished(), (await open()).steps.length);
  const steps = await count();
  expect(steps).toBe(2);
  for (let at = 0; at < steps; at += 1) {
    for (const how of at === 0 ? (["before", "after", "lost", "refused"] as const) : (["before", "after"] as const)) {
      here.close();
      here = world({ full: () => false });
      const id = await finished();
      const before = notes();
      const app = here.launch({ at, how });
      await Promise.race([app.configured, app.death]);
      await quiet();
      expect(notes()).toBe(before);
      await open();
      expect([notes(), stored(id)]).toEqual([before, null]);
    }
  }
});

test("a browser that refuses to write a meeting down asks finished ones to make room, once in a while", async () => {
  const id = await finished(2);
  const { controller } = await open();
  expect(stored(id)).not.toBeNull();
  full = true;
  const set = here.device.set.bind(here.device);
  jest.spyOn(here.device, "set").mockImplementation((each, value) => {
    if (here.device.has(key(id)) && each !== key(id)) throw new Error("QuotaExceededError");
    return set(each, value);
  });
  const next = await controller.start({ title: "No room" });
  await quiet();
  expect(stored(id)).toBeNull();
  controller.setNotes(next, "typed");
  await quiet();
  expect(stored(next)).toMatchObject({ session: { notes: "typed" } });
});

test("a write the browser refuses is enough, whatever the count of what is there says", async () => {
  const id = await finished(2);
  const { controller } = await open();
  const set = here.device.set.bind(here.device);
  jest.spyOn(here.device, "set").mockImplementation((each, value) => {
    if (here.device.has(key(id)) && each !== key(id)) throw new Error("QuotaExceededError");
    return set(each, value);
  });
  await controller.start({ title: "No room" });
  await quiet();
  expect(full).toBe(false);
  expect(stored(id)).toBeNull();
});

test("nor is a refusal lost because finished ones were being looked at just then", async () => {
  const id = await finished(2);
  const older = await finished(8);
  const set = here.device.set.bind(here.device);
  const get = here.notes.get.bind(here.notes);
  const app = here.launch();
  let started = false;
  jest.spyOn(here.notes, "get").mockImplementation((path) => {
    if (!started) {
      started = true;
      jest.spyOn(here.device, "set").mockImplementation((each, value) => {
        if (here.device.has(key(id)) && each !== key(id)) throw new Error("QuotaExceededError");
        return set(each, value);
      });
      roomWasRefused(app.controller as unknown as Parameters<typeof roomWasRefused>[0]);
    }
    return get(path);
  });
  await app.configured;
  await quiet();
  await quiet();
  expect([started, stored(older), stored(id)]).toEqual([true, null, null]);
});

test("the first part goes once a later one has landed, and the later one stays", async () => {
  const id = await finished();
  const part = stored(id)!;
  here.device.set(key(OTHER), JSON.stringify({
    ...part, noteChecked: undefined,
    continues: { path: part.session.notePath, meetingId: id, offsetMs: 20_000, previousEndedAt: part.session.endedAt, part: 2 },
    session: { ...part.session, id: OTHER, transcript: [] },
  }));
  await open();
  expect([stored(id), stored(OTHER) === null]).toEqual([null, false]);
});

test("another workspace's meetings are not touched", async () => {
  const id = await finished();
  const theirs = meetingKey("ws-2", OTHER);
  const raw = JSON.stringify({ ...stored(id)!, session: { ...stored(id)!.session, id: OTHER } });
  here.device.set(theirs, raw);
  await open();
  expect(here.device.get(theirs)).toBe(raw);
});

describe("what a note says of a meeting", () => {
  const at = Date.parse("2026-12-31T15:00:00Z");
  const row = (n: number, startMs: number, text: string, more = {}) => ({ ...fakeSegment(`${OTHER}-mic-${n}-s000`, startMs, text), ...more });
  const session = (transcript: ReturnType<typeof row>[]) => ({
    ...seedSession({ id: OTHER, version: PROTOCOL_VERSION, title: "Planning", startedAt: new Date(at).toISOString(), source: { kind: "in-person" }, device: { platform: "web", name: "a browser" }, transcription: null }),
    state: "complete" as const, endedAt: new Date(at + 120_000).toISOString(), notes: "- typed\n\n## A heading", transcript,
  });
  const whole = session([
    row(0, 0, "Yes."), row(1, 4_000, "Yes, exactly — **that**."), row(2, 9_000, "On the other side", { channel: "system" }),
    row(3, 60_000, "  after a  long silence "), row(4, 64_000, "No.", { speaker: "Sam" }), row(5, 68_000, "Yes.", { speaker: "Sam" }),
  ]);
  const says = (text: string, encrypted = false) =>
    createNoteSplicer({ ...({} as Parameters<typeof createNoteSplicer>[0]), peekNote: async () => ({ path: "a.md", text, etag: "1", encrypted }), workspaceFor: () => "ws-1" })
      .holds(null, whole, "a.md");
  test("all of it, by several people and sides, in turns", async () => {
    expect(await says(renderMeetingNote(whole))).toBe(true);
    expect(await says(renderMeetingNote({ ...whole, transcript: [...whole.transcript].reverse() }))).toBe(true);
  });
  test("not when what was typed isn't there, or it is encrypted", async () => {
    expect(await says(renderMeetingNote({ ...whole, notes: "- other" }))).toBe(false);
    expect(await says(renderMeetingNote(whole), true)).toBe(false);
  });
  test.each(whole.transcript.map((_row, index) => index))("without line %i it doesn't", async (index) => {
    expect(await says(renderMeetingNote({ ...whole, transcript: whole.transcript.filter((_each, at) => at !== index) }))).toBe(false);
  });
});
