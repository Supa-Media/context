import { bucket, onlyNote, writerOver } from "./checkpointFixture";
import { describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { meetingLanding } from "../../features/meetings/landing";
import { harness, memoryStore, settle } from "./fixtures";

/**
 * The note was finished and the answer never came, and then the last clip was heard. Its words are in no note. The
 * times match, so the note used to pass for whole and nobody was told.
 */
async function finishedUnheard(change: (text: string) => string = (text) => text) {
  const notes = bucket();
  const store = memoryStore();
  const { controller, recorder } = await harness({ store, gateway: writerOver(notes) });
  const id = await controller.start({ title: "Review" });
  recorder.emit(fakeSegment("a", 0, "opening"));
  recorder.emit(fakeSegment("c", 20_000, "closing"));
  await settle();
  const send = notes.writeNote;
  notes.writeNote = async (input) => { await send(input); throw Error("reply lost"); };
  await controller.end();
  await settle();
  notes.writeNote = send;
  expect(controller.find(id)!.session.state).toBe("finalizing");
  const note = notes.notes.get(onlyNote(notes).path)!;
  note.text = change(note.text);
  const hear = async (...late: ReturnType<typeof fakeSegment>[]) => {
    controller.apply(id, { type: "segments", segments: late });
    await controller.sync();
    await settle();
    return controller.find(id)!;
  };
  return { notes, store, id, controller, hear };
}

describe("words heard after the note was finished and the answer lost", () => {
  test("are named, and added once when asked", async () => {
    const { notes, id, controller, hear } = await finishedUnheard();
    const before = onlyNote(notes).text;
    const record = await hear(fakeSegment("b", 10_000, "middle"));
    expect(record).toMatchObject({ leftOver: ["b"], session: { state: "complete" } });
    expect(meetingLanding(record)).toMatchObject({ kind: "refused", retry: "sync" });
    expect(onlyNote(notes).text).toBe(before);
    await controller.retry(id);
    await controller.retry(id);
    expect(onlyNote(notes).transcript?.match(/opening|middle|closing/g)?.sort()).toEqual(["closing", "middle", "opening"]);
    expect(controller.find(id)!.leftOver).toBeUndefined();
  });

  test("are still named after the app is opened again", async () => {
    const { notes, store, id, controller, hear } = await finishedUnheard();
    await hear(fakeSegment("b", 10_000, "middle"));
    controller.reset();
    const again = await harness({ store, gateway: writerOver(notes) });
    await settle();
    expect(again.controller.find(id)).toMatchObject({ leftOver: ["b"] });
  });

  test("are never forgotten, whenever the app stops", async () => {
    const { notes, store, id, controller, hear } = await finishedUnheard();
    const set = store.set;
    const disks: [string, string][][] = [];
    store.set = async (key, value) => {
      await set(key, value);
      disks.push(await Promise.all((await store.keys()).map(async (each): Promise<[string, string]> => [each, (await store.get(each))!])));
    };
    await hear(fakeSegment("b", 10_000, "middle"));
    controller.reset();
    const finished = disks.filter((disk) => disk.some(([, value]) => value.includes('"state":"complete"')));
    expect(finished.length).toBeGreaterThan(0);
    // The stops before the clip itself was written down know nothing of it.
    for (const disk of disks.filter((each) => each.some(([, value]) => value.includes("middle")))) {
      const again = memoryStore();
      for (const [key, value] of disk) await again.set(key, value);
      const app = await harness({ store: again, gateway: writerOver(notes) });
      await app.controller.sync();
      await settle();
      expect(app.controller.find(id)).toMatchObject({ leftOver: ["b"], session: { state: "complete" } });
      app.controller.reset();
    }
  });

  test("nothing is said when the note has every word, or somebody changed it", async () => {
    const whole = await finishedUnheard();
    expect((await whole.hear()).leftOver).toBeUndefined();
    const edited = await finishedUnheard((text) => text.replace("opening", "we opened"));
    expect((await edited.hear(fakeSegment("b", 10_000, "middle"))).leftOver).toBeUndefined();
    const unmarked = await finishedUnheard((text) => text.replace("**[00:20] Speaker** — closing", "[00:20] Speaker — closing"));
    expect(onlyNote(unmarked.notes).text).toContain("\n[00:20] Speaker — closing");
    expect((await unmarked.hear()).leftOver).toBeUndefined();
  });
});

/** An older build's meeting, whose note lacks words nobody can place. What was typed is only here until the note is finished. */
test("a full browser finishes the note all the same, and the next opening names the words", async () => {
  const notes = bucket();
  const store = { ...memoryStore(), durable: true };
  const tab = await harness({ store, gateway: writerOver(notes) });
  const id = await tab.controller.start({ title: "Review" });
  tab.recorder.emit(fakeSegment("a", 0, "opening"));
  await settle();
  await tab.controller.sync();
  tab.controller.reset();
  await settle();
  const [key] = await store.keys();
  const record = JSON.parse((await store.get(key!))!);
  delete record.checkpoint.settled;
  const endedAt = new Date(Date.parse(record.session.startedAt) + 40_000).toISOString();
  const transcript = [fakeSegment("a", 0, "opening"), fakeSegment("b", 20_000, "middle")];
  Object.assign(record.session, { state: "finalizing", recordedMs: 40_000, endedAt, transcript, notes: "typed by hand" });
  await store.set(key!, JSON.stringify(record));

  const set = store.set;
  store.set = async () => { throw Error("QuotaExceededError"); };
  const full = await harness({ store, gateway: writerOver(notes) });
  await full.controller.sync();
  await settle();
  expect(onlyNote(notes).text).toContain("typed by hand");
  expect(full.controller.find(id)).toMatchObject({ leftOver: ["b"] });
  full.controller.reset();
  store.set = set;
  const again = await harness({ store, gateway: writerOver(notes) });
  await again.controller.sync();
  await settle();
  expect(again.controller.find(id)).toMatchObject({ leftOver: ["b"], session: { state: "complete" } });
  expect(onlyNote(notes).text).not.toContain("middle");
});
