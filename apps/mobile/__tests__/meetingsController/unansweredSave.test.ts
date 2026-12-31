import { bucket, onlyNote, writerOver } from "./checkpointFixture";
import { describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { meetingLanding } from "../../features/meetings/landing";
import { harness, memoryStore, settle } from "./fixtures";

/**
 * A live save that was sent and never answered: words taken out of the note since stay out, words that never reached it
 * stay on the device, and a finished meeting is one whole note. `stoppedAtEachStep.test.ts` stops the app at every step
 * of the same path.
 */
describe("a save nobody answered", () => {
  /** A bucket that answers as the workspace object does: a version for each revision, and a save sent twice taken once. */
  function versioned() {
    const notes = bucket();
    const { readNote, writeNote } = notes;
    const taken = new Set<string>();
    notes.readNote = async (input) => {
      const note = await readNote(input);
      return { ...note, etag: note.etag.replace("v", "c2.note.r") };
    };
    notes.writeNote = async (input) => {
      const send = JSON.stringify([input.path, input.expectedEtag, input.text]);
      if (input.expectedEtag !== undefined && taken.has(send)) return { path: input.path };
      const result = await writeNote({ ...input, ...(input.expectedEtag ? { expectedEtag: input.expectedEtag.replace("c2.note.r", "v") } : {}) });
      taken.add(send);
      return result;
    };
    return notes;
  }

  test.each(["restart", "same app"])("words taken out of the note after a save nobody answered stay out (%s)", async (mode) => {
    const notes = versioned();
    const store = memoryStore();
    const send = notes.writeNote;
    let lost = false;
    notes.writeNote = async (input) => {
      const answer = await send(input);
      if (lost) throw Error("reply lost");
      return answer;
    };
    const tab = await harness({ store, gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    lost = true;
    tab.recorder.emit(fakeSegment("b", 20_000, "withheld"));
    await settle();
    await tab.controller.sync();
    const note = notes.notes.get(onlyNote(notes).path)!;
    expect(note.text).toContain("withheld");
    note.text = note.text.replace("withheld", "").trimEnd();
    note.version += 1;
    lost = false;
    expect(tab.controller.getSnapshot().live!.checkpoint!.trying?.text).toContain("withheld");
    tab.recorder.emit(fakeSegment("c", 40_000, "closing"));
    await settle();
    let app = tab;
    if (mode === "restart") {
      tab.controller.reset();
      app = await harness({ store, gateway: writerOver(notes), startAt: tab.clock.now() });
    } else await tab.controller.end();
    await app.controller.sync();
    await settle();
    expect(onlyNote(notes).text).not.toContain("withheld");
    expect(onlyNote(notes).transcript?.match(/closing/g)).toHaveLength(1);
    expect(onlyNote(notes).frontmatter.status).toBe("complete");
  });

  test("the save is written down before it is sent: a note put back as it was stays that way after a crash", async () => {
    const notes = versioned();
    const store = memoryStore();
    const send = notes.writeNote;
    let stopped = false;
    notes.writeNote = async (input) => {
      const answer = await send(input);
      return stopped ? new Promise<never>(() => {}) : answer;
    };
    const tab = await harness({ store, gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    const { path, text: before } = onlyNote(notes);
    stopped = true;
    tab.recorder.emit(fakeSegment("b", 20_000, "withheld"));
    await settle();
    void tab.controller.sync();
    await settle();
    const note = notes.notes.get(path)!;
    expect(note.text).toContain("withheld");
    // Nothing in the note says the second save ever arrived. Only the server knows.
    note.text = before;
    note.version += 1;
    stopped = false;
    const disk = memoryStore();
    for (const key of await store.keys()) await disk.set(key, (await store.get(key))!);
    tab.controller.reset();
    const app = await harness({ store: disk, gateway: writerOver(notes), startAt: tab.clock.now() });
    await app.controller.sync();
    await settle();
    expect(onlyNote(notes).text).not.toContain("withheld");
    // The words did arrive, so putting the note back was somebody's choice: they stay on the device, and are not offered.
    const [record] = app.controller.getSnapshot().records;
    expect(record).toMatchObject({ leftOver: [], session: { state: "complete" } });
    expect(onlyNote(notes).frontmatter.status).toBe("complete");
    expect(record!.session.transcript.map(({ text }) => text)).toEqual(["opening", "withheld"]);
  });

  test("a save the server refused leaves the last answered one standing", async () => {
    const notes = bucket();
    const store = memoryStore();
    const send = notes.writeNote;
    let refusing = false;
    notes.writeNote = async (input) => {
      if (refusing) throw new ConvexError({ code: "NOT_AUTHENTICATED", message: "signed out" });
      return send(input);
    };
    const tab = await harness({ store, gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    refusing = true;
    tab.recorder.emit(fakeSegment("b", 20_000, "middle"));
    await settle();
    await tab.controller.sync();
    const { checkpoint } = tab.controller.getSnapshot().live!;
    expect(checkpoint).toMatchObject({ settled: true, segmentWords: ["opening"] });
    expect(checkpoint).not.toHaveProperty("trying");
    refusing = false;
    tab.controller.reset();
    const app = await harness({ store, gateway: writerOver(notes), startAt: tab.clock.now() });
    await app.controller.sync();
    await settle();
    expect(onlyNote(notes).transcript?.match(/opening|middle/g)).toEqual(["opening", "middle"]);
    expect(onlyNote(notes).frontmatter.status).toBe("complete");
  });

  test("a corrected phrase that never landed is not called saved because the note knows its id", async () => {
    const notes = bucket();
    const send = notes.writeNote;
    let network: "up" | "no reply" | "down" = "up";
    notes.writeNote = async (input) => {
      if (network === "down") throw Error("offline");
      const answer = await send(input);
      if (network === "no reply") throw Error("reply lost");
      return answer;
    };
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    const says = async (id: string, at: number, text: string) => {
      tab.recorder.emit(fakeSegment(id, at, text));
      await settle();
      await tab.controller.sync();
    };
    await says("a", 0, "opening");
    network = "no reply";
    await says("b", 20_000, "middle");
    network = "down";
    await says("a", 0, "revised words");
    network = "up";
    await tab.controller.end();
    await tab.controller.sync();
    await settle();
    const [record] = tab.controller.getSnapshot().records;
    expect(record!.session.transcript[0]!.text).toBe("revised words");
    expect(onlyNote(notes).text).not.toContain("revised words");
    expect(meetingLanding(record!)).toMatchObject({ title: "This device has a different copy", retry: null });
  });

  test("the note is asked before the save goes again, and a finished meeting keeps no copy of it", async () => {
    const notes = versioned();
    const send = notes.writeNote;
    const sent: string[] = [];
    let lost = false;
    notes.writeNote = async (input) => {
      sent.push(input.text);
      const answer = await send(input);
      if (lost) throw Error("reply lost");
      return answer;
    };
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    lost = true;
    tab.recorder.emit(fakeSegment("b", 20_000, "middle"));
    await settle();
    await tab.controller.sync();
    lost = false;
    const unanswered = tab.controller.getSnapshot().live!.checkpoint!.trying!.text;
    const before = sent.length;
    expect(tab.controller.getSnapshot().live!.checkpoint!.trying?.text).toContain("middle");
    await tab.controller.end();
    await tab.controller.sync();
    await settle();
    expect(sent.slice(before)).not.toContain(unanswered);
    expect(onlyNote(notes).transcript?.match(/opening|middle/g)).toEqual(["opening", "middle"]);
    const [record] = tab.controller.getSnapshot().records;
    expect(record!.session.state).toBe("complete");
    expect(record!.checkpoint).not.toHaveProperty("trying");
  });

  test("a version that is only a hash is never sent again: the words stay on the device", async () => {
    const notes = bucket();
    const send = notes.writeNote;
    let offline = false;
    notes.writeNote = async (input) => {
      if (offline) throw Error("offline");
      return send(input);
    };
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    offline = true;
    tab.recorder.emit(fakeSegment("b", 20_000, "middle"));
    await settle();
    await tab.controller.sync();
    const { trying } = tab.controller.getSnapshot().live!.checkpoint!;
    expect(trying).toMatchObject({ workspaceId: "ws-1", etag: "v1", segmentWords: ["opening", "middle"] });
    expect(trying).not.toHaveProperty("text");
    offline = false;
    await tab.controller.end();
    await tab.controller.sync();
    await settle();
    // Not in the note, so never called saved: still here, and said so.
    const [record] = tab.controller.getSnapshot().records;
    expect(onlyNote(notes).text).not.toContain("middle");
    expect(record).toMatchObject({ leftOver: ["b"], session: { state: "complete" } });
    expect(onlyNote(notes).frontmatter.status).toBe("complete");
    expect(record!.session.transcript.map(({ text }) => text)).toEqual(["opening", "middle"]);
  });
});
