import { bucket, onlyNote, writerOver } from "./checkpointFixture";
import { describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { meetingLanding } from "../../features/meetings/landing";
import { MEETING_WRITE_SENTENCES } from "../../features/meetings/writeRefusals";
import { ERRORS } from "../../features/meetings/protocol";
import { harness, memoryStore, settle } from "./fixtures";

/**
 * A meeting that ended while nobody could say whether the words its note lacks were lost or taken out. The note is
 * finished with what it has and what was typed; the words stay here until the person adds them, once.
 */

/** A meeting an older build parked: its note says `recording`, and the device holds words it never sent. */
async function parked(change: (text: string) => string = (text) => text) {
  const notes = bucket();
  const store = memoryStore();
  const tab = await harness({ store, gateway: writerOver(notes) });
  const id = await tab.controller.start({ title: "Review" });
  tab.recorder.emit(fakeSegment("a", 0, "opening"));
  await settle();
  await tab.controller.sync();
  tab.controller.setNotes(id, "typed by hand");
  tab.recorder.emit(fakeSegment("b", 20_000, "middle"));
  await settle();
  tab.controller.reset();
  await settle();
  const [key] = await store.keys();
  const record = JSON.parse((await store.get(key!))!);
  delete record.checkpoint.settled;
  record.session.state = "finalizing";
  record.session.recordedMs = 40_000;
  record.session.endedAt = new Date(Date.parse(record.session.startedAt) + 40_000).toISOString();
  record.session.transcript = [fakeSegment("a", 0, "opening"), fakeSegment("b", 20_000, "middle")];
  record.session.notes = "typed by hand";
  record.rejection = { code: ERRORS.invalid, message: MEETING_WRITE_SENTENCES.editedCopy, noticedAt: 1 };
  await store.set(key!, JSON.stringify(record));
  const note = notes.notes.get(onlyNote(notes).path)!;
  expect(note.text).toContain("status: recording");
  note.text = change(note.text);
  const open = async (later = 0) => {
    const app = await harness({ store, gateway: writerOver(notes), startAt: tab.clock.now() + later });
    await app.controller.sync();
    await settle();
    return app;
  };
  return { notes, store, id, open, clock: tab.clock };
}

describe("a meeting that was stuck", () => {
  test("finishes its note after the update, keeps the words, and adds them when asked, once", async () => {
    const { notes, id, open } = await parked();
    let app = await open();
    const note = onlyNote(notes);
    expect(note.frontmatter.status).toBe("complete");
    expect(note.text).toContain("typed by hand");
    expect(note.text).not.toContain("middle");
    expect(note.text).not.toContain("recording-segments");
    const record = app.controller.find(id)!;
    expect(record.session).toMatchObject({ state: "complete", notePath: note.path });
    expect(record.leftOver).toEqual(["b"]);
    expect(meetingLanding(record)).toMatchObject({ kind: "refused", retry: "sync" });

    // Opening the app again asks nothing and changes nothing.
    app.controller.reset();
    app = await open();
    expect(onlyNote(notes).text).toBe(note.text);
    expect(meetingLanding(app.controller.find(id)!)).toMatchObject({ retry: "sync" });

    await app.controller.retry(id);
    await app.controller.retry(id);
    expect(onlyNote(notes).transcript?.match(/opening|middle/g)).toEqual(["opening", "middle"]);
    expect(onlyNote(notes).text.match(/typed by hand/g)).toHaveLength(1);
    expect(meetingLanding(app.controller.find(id)!)).toBeNull();
    expect(app.controller.find(id)!.leftOver).toBeUndefined();
  });

  test("keeps the words when the app stops, or the answer is lost, as its note is finished", async () => {
    const { notes, id, open } = await parked();
    const send = notes.writeNote;
    notes.writeNote = async (input) => { await send(input); throw Error("reply lost"); };
    let app = await open();
    expect(onlyNote(notes).frontmatter.status).toBe("complete");
    notes.writeNote = send;
    app.controller.reset();
    app = await open();
    expect(app.controller.find(id)).toMatchObject({ leftOver: ["b"], session: { state: "complete" } });
    expect(meetingLanding(app.controller.find(id)!)).toMatchObject({ retry: "sync" });
  });

  test("a lost answer to adding them does not add them twice", async () => {
    const { notes, id, open } = await parked();
    const app = await open();
    const send = notes.writeNote;
    notes.writeNote = async (input) => { await send(input); throw Error("reply lost"); };
    const next = await (app.controller.reset(), open());
    await next.controller.retry(id);
    expect(next.controller.find(id)!.leftOver).toEqual(["b"]);
    notes.writeNote = send;
    const last = await (next.controller.reset(), open());
    await last.controller.retry(id);
    expect(onlyNote(notes).transcript?.match(/middle/g)).toHaveLength(1);
    expect(last.controller.find(id)!.leftOver).toBeUndefined();
  });

  test("finishes a note whose words or headings somebody changed, and puts nothing back", async () => {
    for (const change of [
      (text: string) => text.replace("opening", ""),
      (text: string) => text.slice(0, text.indexOf("## Transcript")),
    ]) {
      const { notes, open } = await parked(change);
      await open();
      expect(onlyNote(notes).frontmatter.status).toBe("complete");
      expect(onlyNote(notes).text).not.toMatch(/opening|middle/);
      expect(onlyNote(notes).text).toContain("typed by hand");
    }
  });

  test("never adds them to another meeting's note", async () => {
    const { notes, id, open } = await parked();
    const app = await open();
    const note = notes.notes.get(onlyNote(notes).path)!;
    note.text = note.text.replace(id, "mtg_abcdefghjkmnpqrstv");
    const before = note.text;
    await app.controller.retry(id);
    expect(onlyNote(notes).text).toBe(before);
    expect(app.controller.find(id)!.leftOver).toEqual(["b"]);
  });

  test("is never saved without saying what its note lacks, whenever the app stops", async () => {
    const { store, id, open, notes } = await parked();
    const set = store.set;
    const disks: Map<string, string>[] = [];
    store.set = async (key, value) => {
      await set(key, value);
      const disk = new Map<string, string>();
      for (const each of await store.keys()) disk.set(each, (await store.get(each))!);
      disks.push(disk);
    };
    await open();
    expect(disks.length).toBeGreaterThan(2);
    for (const disk of disks) {
      const again = memoryStore();
      for (const [key, value] of disk) await again.set(key, value);
      const app = await harness({ store: again, gateway: writerOver(notes) });
      await app.controller.sync();
      await settle();
      expect(app.controller.find(id)).toMatchObject({ leftOver: ["b"], session: { state: "complete" } });
      app.controller.reset();
    }
  });

  test("adds what was typed after its note was finished and the answer lost", async () => {
    const { notes, id, open } = await parked();
    const send = notes.writeNote;
    let lost = true;
    notes.writeNote = async (input) => {
      const answer = await send(input);
      if (lost) throw Error("reply lost");
      return answer;
    };
    const app = await open();
    app.controller.setNotes(id, "typed by hand\nand one more line");
    lost = false;
    await app.controller.sync();
    await settle();
    expect(onlyNote(notes).text.match(/typed by hand/g)).toHaveLength(1);
    expect(onlyNote(notes).text.match(/and one more line/g)).toHaveLength(1);
    expect(app.controller.find(id)).toMatchObject({ leftOver: ["b"], session: { state: "complete" } });
  });

  test("never makes a second note when somebody moved the first, until the person asks", async () => {
    const { notes, id, open } = await parked();
    const [[path, note]] = [...notes.notes] as [[string, { text: string; version: number }]];
    notes.notes.delete(path);
    notes.notes.set("elsewhere/review.md", note);
    let app = await open();
    app.controller.reset();
    app = await open();
    expect([...notes.notes.keys()]).toEqual(["elsewhere/review.md"]);
    expect(app.controller.find(id)!.session.state).toBe("finalizing");
    expect(meetingLanding(app.controller.find(id)!)).toMatchObject({ kind: "refused", retry: "sync" });
    await app.controller.retry(id);
    expect(notes.notes.has(path)).toBe(true);
  });

  test("is not called failed for having waited", async () => {
    const { store, id, open } = await parked();
    const [key] = await store.keys();
    await store.set(key!, JSON.stringify({ ...JSON.parse((await store.get(key!))!), retriedAt: 1 }));
    const app = await open(3_600_000);
    expect(app.controller.find(id)!.session.state).toBe("complete");
  });

  test("a second tab that finds the note finished still says what it lacks", async () => {
    const { notes, store, id } = await parked();
    const [one, two] = [await harness({ store, gateway: writerOver(notes) }), await harness({ store, gateway: writerOver(notes) })];
    await one!.controller.sync();
    await two!.controller.sync();
    await settle();
    for (const tab of [one, two]) expect(tab!.controller.find(id)!.leftOver).toEqual(["b"]);
    expect(onlyNote(notes).text).not.toContain("middle");
  });

  test("adding them leaves the note's own end and length alone", async () => {
    const { notes, id, open } = await parked();
    const app = await open();
    const note = notes.notes.get(onlyNote(notes).path)!;
    note.text = note.text.replace(/^ended: .*$/m, "ended: 2026-09-05T20:00:00.000Z").replace(/^duration: .*$/m, "duration: 1h 00m").replace(/^duration-ms: .*$/m, "duration-ms: 3600000");
    await app.controller.retry(id);
    expect(onlyNote(notes).transcript).toContain("middle");
    expect(onlyNote(notes).frontmatter).toMatchObject({ ended: "2026-09-05T20:00:00.000Z", duration: "1h 00m", "duration-ms": "3600000" });
  });

  test("adds nothing for a meeting discarded as they are added", async () => {
    const { notes, id, open } = await parked();
    const read = notes.readNote;
    let during: (() => Promise<void>) | null = null;
    notes.readNote = async (input) => { const note = await read(input); await during?.(); return note; };
    const app = await open();
    during = async () => { during = null; await app.controller.discard(id); };
    await app.controller.retry(id);
    expect(onlyNote(notes).text).not.toContain("middle");
  });

  test("on the Mac, the writer that finished the note adds them", async () => {
    const { notes, store, id } = await parked();
    const [key] = await store.keys();
    await store.set(key!, JSON.stringify({ ...JSON.parse((await store.get(key!))!), typedOnly: true }));
    const { addLeftOver: _none, checkpoint: _live, heal: _heal, ...shell } = writerOver(notes) as never as Record<string, unknown>;
    const app = await harness({ store, gateway: { ...shell, typedWriter: writerOver(notes) } as never });
    await app.controller.sync();
    expect(app.controller.find(id)!.leftOver).toEqual(["b"]);
    await app.controller.retry(id);
    expect(onlyNote(notes).transcript).toContain("middle");
  });

  test("words the server said it had are not offered when only the note's header was put back", async () => {
    const { notes, id, open } = await parked((text) => text.replace(/^recording-segments:.*$/m, 'recording-segments: "v1:"'));
    const app = await open();
    expect(app.controller.find(id)!.leftOver ?? []).not.toContain("a");
    expect(onlyNote(notes).transcript?.match(/opening/g)).toHaveLength(1);
  });

  test("writes nothing for a meeting discarded as its note is finished", async () => {
    const { notes, store, id } = await parked();
    const before = onlyNote(notes).text;
    const app = await harness({ store, gateway: writerOver(notes) });
    const set = store.set;
    store.set = async (key, value) => {
      await set(key, value);
      if (JSON.parse(value).leftOver) { store.set = set; await app.controller.discard(id); }
    };
    await app.controller.sync();
    await settle();
    // It had ended, so its note is kept.
    expect(onlyNote(notes).text).toBe(before);
  });
});
