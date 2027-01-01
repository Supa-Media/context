import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { meetingKey } from "../../features/meetings/keys";
import type { MeetingRecord } from "../../features/meetings/record";
import { mayLetGo } from "../../features/meetings/protocol";
import { recordings } from "../../features/meetings/recordings";
import { quiet, world, type World } from "./stopWorld";

/**
 * A BROWSER LETS A FINISHED MEETING GO, AND ONLY A FINISHED ONE (Dev2, 2026-12-31).
 *
 * Its own record goes once its note was read back. The note is never written, and any doubt keeps the record.
 *
 * Sabotage, each applied, run and reverted: every condition of `mayLetGo` taken out, the note not read, the sound, the
 * other tab and the stored record not asked, and asked only before the note was read, each fail their own.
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
  expect(steps).toEqual(["read note", "forget on device"]);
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
    ["no time it ended", (id) => edit(id, {}, { endedAt: null })],
    ["the note in the trash", () => here.notes.clear()],
    ["another meeting's note there", (id) => {
      const [path, note] = [...here.notes][0]!;
      here.notes.set(path, { ...note, text: note.text.replaceAll(id, OTHER) });
    }],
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
