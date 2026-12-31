import { expect, jest, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { finishRemovals } from "../../features/meetings/controller/discard";
import { removalLanding } from "../../features/meetings/landing";
import { deleteWaiting } from "../../features/meetings/leftWaiting";
import { meetingsAppOver } from "../../features/meetings/meetingsApp";
import { bucket, writerOver } from "./checkpointFixture";
import { harness, memoryStore, settle } from "./fixtures";

/**
 * Discarding a meeting moves the note it was saved into while it recorded to the trash (Dev2, 2026-12-31).
 *
 * One result, wherever it stops: nothing of the meeting on the device, and its note in the trash once.
 */
async function savedWhileRecording(notes = bucket(), store = memoryStore()) {
  const tab = await harness({ gateway: writerOver(notes), store });
  const id = await tab.controller.start({ title: "Call" });
  tab.recorder.emit(fakeSegment("seg-1", 0, "said and saved"));
  await tab.controller.sync();
  expect(notes.notes.size).toBe(1);
  return { ...tab, id, notes, store };
}

const unreachable = async () => { throw new ConvexError({ code: "UNKNOWN", message: "server prose" }); };

test("the saved note moves to the trash, and nothing is left on the device", async () => {
  const { controller, id, notes } = await savedWhileRecording();
  await controller.discard(id);
  expect(notes.notes.size).toBe(0);
  expect(notes.trashed).toHaveLength(1);
  expect(notes.trashed[0]).toContain("said and saved");
  expect(controller.find(id)).toBeUndefined();
  expect(controller.getSnapshot().captureError).toBeNull();
});

test("with no connection the words go at once, and the note follows when it is back", async () => {
  const { controller, id, notes, store } = await savedWhileRecording();
  const trash = notes.trashNote;
  notes.trashNote = unreachable;
  controller.setOffline(true);
  await controller.discard(id);
  expect(notes.notes.size).toBe(1);
  expect(controller.find(id)?.discarding).toBe(true);
  expect(removalLanding(controller.find(id)!)?.detail).toContain("moves to the trash when");
  const kept = await Promise.all((await store.keys()).map((key) => store.get(key)));
  expect(kept.join()).not.toContain("said and saved");

  notes.trashNote = trash;
  controller.setOffline(false);
  await settle();
  expect(notes.notes.size).toBe(0);
  expect(notes.trashed).toHaveLength(1);
  expect(controller.find(id)).toBeUndefined();
});

test.each(["before", "after"])("an app stopped just %s the note moved finishes when it is next opened, once", async (when) => {
  const { controller, id, notes, store } = await savedWhileRecording();
  const trash = notes.trashNote;
  notes.trashNote = async (args) => {
    if (when === "after") await trash(args);
    return unreachable();
  };
  await controller.discard(id);
  notes.trashNote = trash;

  const next = await harness({ gateway: writerOver(notes), store });
  await settle();
  expect(notes.notes.size).toBe(0);
  expect(notes.trashed).toHaveLength(1);
  expect(next.controller.find(id)).toBeUndefined();
});

test("a save already sent is waited for, so the note can't come back", async () => {
  const notes = bucket();
  const write = notes.writeNote;
  let land!: () => void, sent!: () => void;
  const landing = new Promise<void>((done) => { land = done; });
  const sending = new Promise<void>((done) => { sent = done; });
  notes.writeNote = async (args) => { sent(); await landing; return write(args); };
  const tab = await harness({ gateway: writerOver(notes) });
  const id = await tab.controller.start({ title: "Call" });
  tab.recorder.emit(fakeSegment("seg-1", 0, "said and saved"));
  const saving = tab.controller.sync();
  await sending;
  const discarding = tab.controller.discard(id);
  await settle();
  land();
  await Promise.all([saving, discarding]);
  expect(notes.notes.size).toBe(0);
  expect(notes.trashed).toHaveLength(1);
});

test("a note edited while it is being moved is read again, and goes with the edit", async () => {
  const { controller, id, notes } = await savedWhileRecording();
  const trash = notes.trashNote;
  notes.trashNote = async (args) => {
    notes.trashNote = trash;
    const note = notes.notes.get(args.path)!;
    notes.notes.set(args.path, { text: `${note.text}\ntyped in the note`, version: note.version + 1 });
    return trash(args);
  };
  await controller.discard(id);
  expect(notes.trashed).toHaveLength(1);
  expect(notes.trashed[0]).toContain("typed in the note");
});

test("another note at that path is left alone", async () => {
  const { controller, id, notes } = await savedWhileRecording();
  const [path] = [...notes.notes.keys()];
  notes.notes.set(path!, { text: "# Something else\n", version: 9 });
  await controller.discard(id);
  expect(notes.notes.size).toBe(1);
  expect(notes.trashed).toHaveLength(0);
  expect(controller.find(id)).toBeUndefined();
});

test("a note this person may not move is named until they press again, and never on another recording", async () => {
  const { controller, id, notes, store } = await savedWhileRecording();
  notes.trashNote = async () => { throw new ConvexError({ code: "FORBIDDEN", message: "server prose" }); };
  await controller.discard(id);
  expect(removalLanding(controller.find(id)!)?.detail).toContain("delete it from your files");
  expect(controller.getSnapshot().captureError).toBeNull();

  // Opening the app asks again, and does not take that for the person's yes.
  const next = await harness({ gateway: writerOver(notes), store });
  await settle();
  expect(next.controller.find(id)?.removal).toBe("stays");
  await next.controller.discard(id);
  expect(next.controller.find(id)).toBeUndefined();
  expect(notes.notes.size).toBe(1);
});

test("a workspace too busy to answer the read is asked again by itself", async () => {
  jest.useFakeTimers({ doNotFake: ["Date", "queueMicrotask", "nextTick", "setImmediate"] });
  try {
    const world = savedWhileRecording();
    await jest.advanceTimersByTimeAsync(10);
    const { controller, id, notes } = await world;
    const read = notes.readNote;
    notes.readNote = async () => { throw new ConvexError({ code: "STORAGE_UNSAFE", message: "server prose" }); };
    await controller.discard(id);
    expect(controller.find(id)?.removal).toBe("waits");
    notes.readNote = read;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(notes.trashed).toHaveLength(1);
    expect(controller.find(id)).toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});

test("a first save nobody answered is looked for again, since it may still land", async () => {
  const notes = bucket();
  const write = notes.writeNote;
  let late!: () => Promise<unknown>;
  notes.writeNote = async (args) => { late = () => write(args); return unreachable(); };
  const store = memoryStore();
  const tab = await harness({ gateway: writerOver(notes), store });
  const id = await tab.controller.start({ title: "Call" });
  tab.recorder.emit(fakeSegment("seg-1", 0, "said and saved"));
  await tab.controller.sync();
  await tab.controller.discard(id);
  expect(tab.controller.find(id)?.removal).toBe("waits");
  tab.controller.reset();

  await late();
  const next = await harness({ gateway: writerOver(notes), store });
  await settle();
  expect(notes.trashed).toHaveLength(1);
  expect(next.controller.find(id)).toBeUndefined();
});

test("deleting the rest of a meeting that has ended keeps the note already saved", async () => {
  const { controller, id, notes } = await savedWhileRecording();
  notes.writeNote = unreachable;
  await controller.end();
  await settle();
  expect(controller.find(id)?.session.state).toBe("finalizing");
  expect(await deleteWaiting(meetingsAppOver(controller), [id])).toBe(true);
  expect(controller.find(id)).toBeUndefined();
  expect(notes.notes.size).toBe(1);
  expect(notes.trashed).toHaveLength(0);
});

test("a part added to an earlier note leaves that note where it is", async () => {
  const { controller, recorder, notes } = await savedWhileRecording();
  await controller.end();
  await settle();
  const [path] = [...notes.notes.keys()];
  const first = controller.getSnapshot().records[0]!.session;
  const id = await controller.continueMeeting({ continues: { path: path!, meetingId: first.id, offsetMs: 0, previousEndedAt: null }, title: "Call", destination: null } as never);
  recorder.emit(fakeSegment("seg-2", 0, "a second part"));
  await controller.sync();
  await controller.discard(id!);
  expect(notes.notes.size).toBe(1);
  expect(notes.trashed).toHaveLength(0);
});

test("a workspace that never answers again can be let go after a day", async () => {
  const { controller, id, notes, clock } = await savedWhileRecording();
  notes.readNote = unreachable;
  await controller.discard(id);
  await controller.discard(id);
  expect(controller.find(id)?.removal).toBe("waits");
  clock.advance(25 * 60 * 60_000);
  await controller.discard(id);
  expect(controller.find(id)?.removal).toBe("stays");
  await controller.discard(id);
  expect(controller.find(id)).toBeUndefined();
});

test("signing out while one waiting note is asked for leaves the others alone", async () => {
  const { controller, id, notes, recorder } = await savedWhileRecording();
  const trash = notes.trashNote;
  notes.trashNote = unreachable;
  await controller.discard(id);
  await controller.start({ title: "Second" });
  recorder.emit(fakeSegment("seg-9", 0, "more"));
  await controller.sync();
  await controller.discard(controller.getSnapshot().live!.session.id);
  notes.trashNote = async (args) => { controller.reset(); return trash(args); };
  await expect(finishRemovals(controller)).resolves.toBeUndefined();
  expect(notes.trashed).toHaveLength(1);
});
