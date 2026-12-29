import { unsavedMeetings, wouldBeLost } from "../../features/meetings/unsaved";
import { meetingLanding } from "../../features/meetings/landing";
import { describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { fakeSegment } from "../../features/meetings/capture/fake";
import { createConvexGateway, MEETING_WRITE_SENTENCES } from "../../features/meetings/convexGateway";
import { seedSession } from "../../features/meetings/session";
import { ERRORS, PROTOCOL_VERSION, type MeetingSession } from "../../features/meetings/protocol";
import { parseMeetingNote, renderMeetingNote } from "@context/meetings/note";
import { harness, memoryStore, settle, type FakeGateway } from "./fixtures";

/**
 * A MEETING IS SAVED AS IT RECORDS, AND A SHORT NOTE IS REPAIRED ON OPENING.
 *
 * Save each live batch and check completed notes again on relaunch.
 *
 * ## Sabotage record
 *
 *   `saveAsYouGo` returning before the gateway call              2 of 5 fail
 *   finalize not passed `record.checkpoint`                      1 of 5 fail
 *   `healFinishedNotes` not called from `configure`              1 of 5 fail
 *   `apply` not carrying `checkpoint` onto the next record       2 of 5 fail
 */

/** A bucket of notes by path, with an etag that moves on every write. */
function bucket() {
  const notes = new Map<string, { text: string; version: number }>();
  let writes = 0;
  const refuse = (code: string) => new ConvexError({ code, message: "server prose" });
  return {
    notes,
    writes: () => writes,
    readNote: async ({ path }: { workspaceId: string; path: string }) => {
      const note = notes.get(path);
      if (note === undefined) throw refuse("FILE_NOT_FOUND");
      return { path, text: note.text, etag: `v${note.version}` };
    },
    writeNote: async ({ path, text, expectedEtag }: { workspaceId: string; path: string; text: string; expectedEtag?: string }) => {
      const note = notes.get(path);
      if (note !== undefined && expectedEtag !== `v${note.version}`) throw refuse("CONFLICT");
      writes += 1;
      notes.set(path, { text, version: (note?.version ?? 0) + 1 });
      return { path };
    },
  };
}

function writerOver(store: ReturnType<typeof bucket>): FakeGateway {
  return createConvexGateway({
    writeNote: store.writeNote,
    readNote: store.readNote,
    resolveWorkspaceId: () => "ws-1",
    now: () => "2026-09-05T19:00:00.000Z",
  }) as unknown as FakeGateway;
}

function onlyNote(store: ReturnType<typeof bucket>) {
  expect(store.notes.size).toBe(1);
  const [path, note] = [...store.notes.entries()][0]!;
  return { path, ...parseMeetingNote(note.text), text: note.text };
}

describe("a meeting saved as it records", () => {
  test("the note exists after the first words, and grows with the meeting", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Untitled meeting" });
    tab.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    await settle();
    await tab.controller.sync();

    const first = onlyNote(notes);
    expect(first.transcript).toContain("what are some things we want to test");
    expect(first.frontmatter.status).toBe("recording");

    // Every batch is saved before End, even within the first minute.
    tab.recorder.emit(fakeSegment("seg-2", 20_000, "we need to run a pass"));
    tab.clock.advance(20_000);
    await settle();
    await tab.controller.sync();
    expect(onlyNote(notes).transcript).toContain("we need to run a pass");
    const before = notes.writes();
    await tab.controller.sync();
    expect(notes.writes()).toBe(before);

    // A minute on: the words so far are added.
    tab.recorder.emit(fakeSegment("seg-3", 70_000, "ship it on Monday"));
    tab.clock.advance(50_000);
    await settle();
    await tab.controller.sync();
    const grown = onlyNote(notes);
    expect(grown.transcript).toContain("we need to run a pass");
    expect(grown.transcript).toContain("ship it on Monday");
    expect(grown.path).toBe(first.path);
  });

  test("a failed live save retries without another word or an End", async () => {
    const notes = bucket();
    let offline = true;
    const tab = await harness({ gateway: writerOver({ ...notes, writeNote: async (args) => {
      if (offline) throw new Error("offline");
      return notes.writeNote(args);
    } }) });
    await tab.controller.start({ title: "Interview" });
    tab.recorder.emit(fakeSegment("first", 0, "only phrase"));
    await settle();
    await tab.controller.sync();
    expect(notes.notes.size).toBe(0);
    offline = false;
    await tab.controller.sync();
    expect(onlyNote(notes).transcript).toContain("only phrase");
  });

  test("a corrected phrase cannot swallow an identical earlier word", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("late", 20_000, "go now"));
    await settle();
    await tab.controller.sync();
    const note = onlyNote(notes);
    notes.notes.get(note.path)!.text = note.text.replace("go now", "go now please");
    tab.recorder.emit(fakeSegment("early", 0, "go"));
    await settle();
    await tab.controller.sync();
    await tab.controller.end();
    await tab.controller.sync();
    expect(onlyNote(notes).transcript).toContain("go now please");
    expect(onlyNote(notes).transcript?.match(/\bgo\b/g)).toHaveLength(2);
  });

  test("a correction in the second segment of one turn survives repair", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("first", 0, "begin here"));
    tab.recorder.emit(fakeSegment("second", 2_000, "wrong name"));
    await settle();
    await tab.controller.sync();
    const note = onlyNote(notes);
    notes.notes.get(note.path)!.text = note.text.replace("wrong name", "correct name");
    await tab.controller.end();
    await tab.controller.sync();
    await settle();
    await harness({ store: tab.store, gateway: writerOver(notes), startAt: tab.clock.now() });
    await settle();
    expect(onlyNote(notes).transcript).toContain("correct name");
    expect(onlyNote(notes).transcript).not.toContain("wrong name");
  });

  test("a corrected word does not acknowledge a new identical one in the same turn", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("first", 0, "no"));
    await settle();
    await tab.controller.sync();
    const note = onlyNote(notes);
    notes.notes.get(note.path)!.text = note.text.replace(" — no", " — yes");
    tab.recorder.emit(fakeSegment("next", 2_000, "next"));
    tab.recorder.emit(fakeSegment("last", 4_000, "yes"));
    await settle();
    await tab.controller.sync();
    expect(onlyNote(notes).transcript?.match(/\byes\b/g)).toHaveLength(2);
  });

  test("a lost second reply after a grouped append does not repeat its suffix", async () => {
    const notes = bucket();
    const write = notes.writeNote;
    notes.writeNote = async input => {
      const result = await write(input);
      if (notes.writes() === 2) throw Error("lost reply");
      return result;
    };
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 20000, "opening"));
    await settle();
    await tab.controller.sync();
    const first = onlyNote(notes);
    notes.notes.get(first.path)!.text = first.text.replace(/^recording-segments:.*$/m, "$& # keep");
    tab.recorder.emit(fakeSegment("b", 22000, "closing"));
    await settle();
    await tab.controller.sync();
    tab.recorder.emit(fakeSegment("c", 21000, "late middle"));
    await settle();
    await tab.controller.end();
    await tab.controller.sync();
    expect(onlyNote(notes).text).not.toContain("recording-segments:");
    expect(onlyNote(notes).text).toContain("# keep");
    expect(onlyNote(notes).transcript?.match(/late middle/g)).toHaveLength(1);
    expect(onlyNote(notes).transcript?.match(/closing/g)).toHaveLength(1);
  });

  test("a correction cannot acknowledge another word at the same printed second", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "yes"));
    await settle();
    await tab.controller.sync();
    const note = onlyNote(notes);
    notes.notes.get(note.path)!.text = note.text.replace(" — yes", " — yes please");
    tab.recorder.emit(fakeSegment("b", 400, "yes"));
    await settle();
    await tab.controller.sync();
    expect(onlyNote(notes).transcript?.match(/yes/g)).toHaveLength(2);
    tab.recorder.emit(fakeSegment("c", 800, "yes"));
    await settle();
    await tab.controller.sync();
    expect(onlyNote(notes).transcript?.match(/yes/g)).toHaveLength(3);
  });

  test.each([1, 2])("a lost reply on write %i neither duplicates nor skips a phrase", async lost => {
    const notes = bucket();
    const write = notes.writeNote;
    notes.writeNote = async input => {
      const result = await write(input);
      if (notes.writes() === lost) throw Error("Reply lost");
      return result;
    };
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("later", 20_000, "later words"));
    tab.recorder.emit(fakeSegment("grouped", 22_000, "second phrase"));
    await settle();
    await tab.controller.sync();
    tab.recorder.emit(fakeSegment("early", 18_000, "earlier words"));
    await settle();
    if (lost === 2) await tab.controller.sync();
    await tab.controller.end();
    await tab.controller.sync();
    const text = onlyNote(notes).transcript!;
    expect(text.match(/earlier words/g)).toHaveLength(1);
    expect(text.match(/later words/g)).toHaveLength(1);
    expect(text.match(/second phrase/g)).toHaveLength(1);
  });

  test("a late phrase survives an edited transcript and finalization", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("second", 20_000, "wrong name"));
    await settle();
    await tab.controller.sync();
    const note = onlyNote(notes);
    notes.notes.get(note.path)!.text = note.text.replace("wrong name", "correct name");
    tab.recorder.emit(fakeSegment("first", 0, "earlier"));
    await settle();
    await tab.controller.sync();
    await tab.controller.end();
    await tab.controller.sync();
    const saved = onlyNote(notes).transcript!;
    expect(saved).toContain("correct name");
    expect(saved).not.toContain("wrong name");
    expect(saved.match(/earlier/g)).toHaveLength(1);
    await settle();
    await harness({ store: tab.store, gateway: writerOver(notes), startAt: tab.clock.now() });
    await settle();
    expect(onlyNote(notes).transcript).toBe(saved);
  });

  test("late chunks and repeated phrases survive without replacing someone’s notes", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("second", 20_000, "yes indeed"));
    await settle();
    await tab.controller.sync();
    const note = onlyNote(notes);
    notes.notes.get(note.path)!.text = note.text.replace("## My notes", "## My notes\n\nA manual edit");
    tab.recorder.emit(fakeSegment("first", 0, "earlier"));
    tab.recorder.emit(fakeSegment("third", 40_000, "yes indeed"));
    await settle();
    await tab.controller.sync();
    const result = onlyNote(notes);
    expect(result.notes).toContain("A manual edit");
    expect(result.transcript).toMatch(/earlier[\s\S]*yes indeed[\s\S]*yes indeed/);
    await tab.controller.end();
    await tab.controller.sync();
    expect(onlyNote(notes).transcript).toBe(result.transcript);
  });

  test("a different note at the checkpoint path never acknowledges the recording", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("first", 0, "first words"));
    await settle();
    await tab.controller.sync();
    const path = onlyNote(notes).path;
    notes.notes.set(path, { text: "# A different note", version: 2 });
    tab.recorder.emit(fakeSegment("second", 12_000, "later words"));
    await settle();
    await tab.controller.sync();
    expect(tab.controller.getSnapshot().live?.acked.segmentIds).not.toContain("second");
    await tab.controller.end();
    expect(tab.controller.getSnapshot().records[0]?.session.notePath).toBeNull();
    expect(notes.notes.get(path)?.text).toBe("# A different note");
  });

  test("ending it completes the same note, with no seam, and adds what was typed", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    const id = await tab.controller.start({ title: "Untitled meeting" });
    tab.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    await settle();
    await tab.controller.sync();

    tab.controller.setNotes(id, "ask about Monday");
    tab.recorder.emit(fakeSegment("seg-2", 30_000, "ship it on Monday"));
    tab.clock.advance(40_000);
    await settle();
    await tab.controller.end();
    await tab.controller.sync();
    await settle();

    const note = onlyNote(notes);
    expect(note.frontmatter.status).toBe("complete");
    expect(note.transcript).toContain("what are some things we want to test");
    expect(note.transcript).toContain("ship it on Monday");
    expect(note.text).not.toContain("_Resumed ");
    expect(note.notes ?? "").toContain("ask about Monday");
    const record = tab.controller.getSnapshot().records.find((r) => r.session.id === id)!;
    expect(record.session.notePath).toBe(note.path);
  });

  test("a same-ID correction replaces only an unchanged machine turn", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "draft words"));
    await settle();
    await tab.controller.sync();
    tab.recorder.emit(fakeSegment("a", 0, "revised words"));
    await settle();
    await tab.controller.end();
    await tab.controller.sync();
    expect(onlyNote(notes).text).toContain("revised words");
    expect(onlyNote(notes).text).not.toContain("draft words");
  });

  test("a restored header cannot reintroduce removed speech", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    const header = onlyNote(notes).text.match(/^recording-segments:.*$/m)![0];
    tab.recorder.emit(fakeSegment("b", 20000, "private"));
    tab.recorder.emit(fakeSegment("c", 40000, "last"));
    await settle();
    await tab.controller.sync();
    const current = onlyNote(notes);
    notes.notes.get(current.path)!.text = current.text.replace(/^recording-segments:.*$/m, header).replace("private", "deleted");
    await tab.controller.end();
    await tab.controller.sync();
    expect(onlyNote(notes).text).not.toContain("private");
    expect(onlyNote(notes).transcript?.match(/last/g)).toHaveLength(1);
    expect(tab.controller.getSnapshot().records[0]!.rejection).toBeDefined();
  });

  test("a lost reply cannot certify different words for the same ID", async () => {
    const notes = bucket();
    const write = notes.writeNote;
    notes.writeNote = async input => {
      const result = await write(input);
      if (notes.writes() === 1) throw Error("reply lost");
      return result;
    };
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "first draft"));
    await settle();
    await tab.controller.sync();
    tab.recorder.emit(fakeSegment("a", 0, "revised words"));
    await settle();
    await tab.controller.end();
    await tab.controller.sync();
    const record = tab.controller.getSnapshot().records[0]!;
    expect(record.session.transcript[0]!.text).toBe("revised words");
    if (!onlyNote(notes).text.includes("revised words")) expect(record.rejection).toBeDefined();
  });

  test.each([[true, 20000], [false, 20000], [false, 2000]] as [boolean, number][])("an incomplete header never restores deleted speech (legacy %s, spacing %i)", async (legacy, spacing) => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    const record = tab.controller.getSnapshot().live!;
    const first = onlyNote(notes);
    const rows = [...record.session.transcript, fakeSegment("b", spacing, "private"), fakeSegment("c", spacing * 2, "last")];
    const edited = renderMeetingNote({ ...record.session, transcript: [rows[0]!, rows[2]!] });
    const header = first.text.match(/^recording-segments:.*$/m)![0];
    const text = legacy ? edited : edited.replace("---\n", "---\n" + header + "\n");
    notes.notes.set(first.path, { text, version: 5 });
    const gateway = writerOver(notes);
    const checkpoint = legacy ? { path: first.path, title: record.session.title } : record.checkpoint;
    await expect(gateway.finalize(null, { ...record.session, state: "finalizing", transcript: rows }, null, checkpoint)).rejects.toThrow();
    expect(onlyNote(notes).text).toBe(text);
  });

  test.each(["read", "before", "after", "conflict"])("the second save recovers after a failure %s", async mode => {
    const notes = bucket();
    const read = notes.readNote;
    const write = notes.writeNote;
    let fail = false;
    notes.readNote = async input => {
      if (fail && mode === "read") throw Error("offline");
      return read(input);
    };
    notes.writeNote = async input => {
      if (fail && mode === "before") throw new ConvexError({ code: "NOT_AUTHENTICATED", message: "signed out" });
      if (fail && mode === "conflict") {
        const live = notes.notes.get(input.path)!;
        live.version++;
        live.text = live.text.replace("## My notes", "## My notes\n\nmanual");
      }
      const result = await write(input);
      if (fail && mode === "after") throw Error("reply lost");
      return result;
    };
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 5000, "opening"));
    await settle();
    await tab.controller.sync();
    const first = onlyNote(notes);
    notes.notes.get(first.path)!.text = first.text.replace("opening", "corrected");
    fail = true;
    tab.recorder.emit(fakeSegment("b", 20000, "middle"));
    await settle();
    await tab.controller.sync();
    fail = false;
    await tab.controller.sync();
    expect(onlyNote(notes).text).toContain("middle");
    tab.recorder.emit(fakeSegment("c", 40000, "closing"));
    await settle();
    await tab.controller.end();
    await tab.controller.sync();
    const result = onlyNote(notes);
    expect(result.text).toContain("corrected");
    expect(result.transcript?.match(/middle/g)).toHaveLength(1);
    expect(result.text).toContain("closing");
    expect(result.frontmatter.status).toBe("complete");
  });

  test("a leading flag survives a full machine turn rebuild", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    const id = await tab.controller.start({ title: "Review" });
    tab.controller.apply(id, { type: "flag", at: 1000, label: "ask later" });
    tab.recorder.emit(fakeSegment("a", 5000, "opening"));
    await settle();
    await tab.controller.sync();
    tab.recorder.emit(fakeSegment("b", 20000, "closing"));
    await settle();
    await tab.controller.sync();
    await tab.controller.end();
    await tab.controller.sync();
    expect(onlyNote(notes).text.match(/ask later/g)).toHaveLength(1);
  });

  test("a successful create followed by another outage keeps the first proof", async () => {
    const notes = bucket();
    const write = notes.writeNote;
    const read = notes.readNote;
    let offline = false;
    notes.writeNote = async input => {
      if (offline) throw Error("offline");
      const result = await write(input);
      if (notes.writes() === 1) {
        offline = true;
        throw Error("lost reply");
      }
      return result;
    };
    notes.readNote = input => offline ? Promise.reject(Error("offline")) : read(input);
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    tab.recorder.emit(fakeSegment("b", 20000, "closing"));
    await settle();
    await tab.controller.sync();
    offline = false;
    await tab.controller.sync();
    await tab.controller.end();
    await tab.controller.sync();
    expect(onlyNote(notes).text).toContain("closing");
    expect(onlyNote(notes).frontmatter.status).toBe("complete");
  });

  test("a restored prior version cannot authorize a retry after an ambiguous commit", async () => {
    const notes = bucket();
    const write = notes.writeNote;
    notes.writeNote = async input => {
      const prior = notes.notes.get(input.path);
      const result = await write(input);
      if (prior && notes.writes() === 2) {
        notes.notes.set(input.path, prior); // exact bytes and identical ETag
        throw Error("lost reply");
      }
      return result;
    };
    const tab = await harness({ gateway: writerOver(notes) });
    await tab.controller.start({ title: "Review" });
    tab.recorder.emit(fakeSegment("a", 0, "opening"));
    await settle();
    await tab.controller.sync();
    tab.recorder.emit(fakeSegment("b", 20000, "withheld"));
    await settle();
    await tab.controller.sync();
    await tab.controller.end();
    await tab.controller.sync();
    expect(onlyNote(notes).text).not.toContain("withheld");
    expect(tab.controller.getSnapshot().records[0]?.rejection).toBeDefined();
  });

  test("a meeting renamed after its first save keeps its note, under the new heading", async () => {
    const notes = bucket();
    const tab = await harness({ gateway: writerOver(notes) });
    const id = await tab.controller.start({ title: "Untitled meeting" });
    tab.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    await settle();
    await tab.controller.sync();
    const firstPath = onlyNote(notes).path;

    tab.controller.setTitle(id, "Test planning");
    tab.clock.advance(10_000);
    await tab.controller.end();
    await tab.controller.sync();
    await settle();

    const note = onlyNote(notes);
    expect(note.path).toBe(firstPath);
    expect(note.text).toContain("\n# Test planning\n");
  });
});

describe("a finished meeting checked against its note on opening", () => {
  async function filedThenCut(delay = 30 * 60_000, typed = "") {
    const store = memoryStore();
    const notes = bucket();
    const tab = await harness({ store, gateway: writerOver(notes) });
    const id = await tab.controller.start({ title: "Untitled meeting" });
    tab.recorder.emit(fakeSegment("seg-1", 0, "what are some things we want to test"));
    tab.recorder.emit(fakeSegment("seg-2", delay, "ship it on Monday"));
    if (typed) tab.controller.setNotes(id, typed);
    tab.clock.advance(31 * 60_000);
    await settle();
    await tab.controller.sync();
    await settle();
    await tab.controller.end();
    await tab.controller.sync();
    await settle();

    // The note is cut back to its first words, the way another tab filed it.
    const [path] = [...notes.notes.keys()];
    const session = tab.controller.getSnapshot().records.find((r) => r.session.id === id)!.session;
    const short = renderMeetingNote({ ...session, notes: "", recordedMs: delay, endedAt: new Date(Date.parse(session.startedAt) + delay).toISOString(), transcript: session.transcript.slice(0, 1) }, { now: "x" });
    notes.notes.set(path!, { text: short, version: 7 });
    return { store, notes, path: path!, at: tab.clock.now() };
  }

  test.each([2_000, 30 * 60_000])("the words the note lacks at %i are added once", async delay => {
    const { store, notes, path, at } = await filedThenCut(delay);
    await harness({ store, gateway: writerOver(notes), startAt: at });
    await settle();
    await settle();
    expect(parseMeetingNote(notes.notes.get(path)!.text).transcript).toContain("ship it on Monday");
  });

  test("a shorter copy with uncertain additions is visible after relaunch", async () => {
    const { store, notes, at } = await filedThenCut(65000, "agenda and next steps");
    const tab = await harness({ store, gateway: writerOver(notes), startAt: at });
    await settle();
    await settle();
    const record = tab.controller.getSnapshot().records[0]!;
    expect(record.session.notes).toContain("next steps");
    expect(meetingLanding(record)?.detail).toContain("different copy");
    const path = record.session.notePath!;
    const earlier = notes.notes.get(path)!;
    expect(wouldBeLost(record)).toBe(true);
    expect((await unsavedMeetings(store, [])).has(record.session.id)).toBe(true);
    for (const status of ["", "status: finalizing", "status: recording"]) {
      const text = earlier.text.replace(/^status:.*$/m, status);
      notes.notes.set(path, { text, version: 8 });
      await tab.controller.retry(record.session.id);
      expect(notes.notes.get(path)!.text).toBe(text);
      expect(meetingLanding(tab.controller.getSnapshot().records[0]!)?.detail).toContain("different copy");
    }
    notes.notes.delete(path);
    await tab.controller.retry(record.session.id);
    expect(meetingLanding(tab.controller.getSnapshot().records[0]!)?.detail).toContain("different copy");
    notes.notes.set(path, { text: earlier.text.replace(record.session.id, "mtg_other"), version: 11 });
    await tab.controller.retry(record.session.id);
    expect(meetingLanding(tab.controller.getSnapshot().records[0]!)?.detail).toContain("different copy");
  });

  test("and it is asked only once per meeting", async () => {
    const { store, notes, at } = await filedThenCut();
    await harness({ store, gateway: writerOver(notes), startAt: at });
    await settle();
    await settle();
    const after = notes.writes();
    await harness({ store, gateway: writerOver(notes), startAt: at });
    await settle();
    await settle();
    expect(notes.writes()).toBe(after);
  });
});

describe("the checkpoint holds the same transcript guard finalize does", () => {
  /*
    finalize refuses a transcript naming another meeting (`assertOwnTranscript`).
    A checkpoint writes the note mid-recording, so without the same guard the
    foreign words reach the customer's note before finalize would refuse them.
  */
  function recording(transcript: MeetingSession["transcript"]): MeetingSession {
    return {
      ...seedSession({
        id: "mtg_abcdefghjkmnpqrstv",
        version: PROTOCOL_VERSION,
        title: "Design review",
        startedAt: "2026-09-05T18:50:00.000Z",
        source: { kind: "in-person" },
        device: { platform: "ios", name: "Nora's phone" },
        transcription: "on-device",
      }),
      state: "recording",
      transcript,
    };
  }

  test("healing an old note respects redactions and refuses foreign speech", async () => {
    const notes = bucket();
    const gateway = writerOver(notes) as unknown as {
      heal: (to: null, session: MeetingSession) => Promise<void>;
      finalize: (to: null, session: MeetingSession, continues: null, checkpoint: { path: string; title: string }) => Promise<unknown>;
    };
    const saved = {
      ...recording([fakeSegment("first", 0, "private words"), fakeSegment("last", 20_000, "ending")]),
      notePath: "old.md", state: "complete" as const, endedAt: "2026-09-05T18:58:00.000Z",
    };
    const text = renderMeetingNote(saved).replace("private words", "redacted");
    notes.notes.set(saved.notePath, { text, version: 1 });
    await gateway.heal(null, saved);
    expect(onlyNote(notes).text).not.toContain("private words");
    const checkpoint = { path: saved.notePath, title: saved.title };
    await gateway.finalize(null, saved, null, checkpoint);
    expect(onlyNote(notes).text).not.toContain("private words");
    await expect(gateway.heal(null, { ...saved, endedAt: "2026-09-05T18:59:00.000Z", notes: "extra typed line" })).rejects.toThrow(/different copy/);
    expect(onlyNote(notes).text).not.toContain("extra typed line");
    const interrupted = renderMeetingNote({ ...saved, state: "recording" }).replace("private words", "redacted");
    notes.notes.set(saved.notePath, { text: interrupted, version: 2 });
    await gateway.heal(null, saved);
    expect(onlyNote(notes).text).not.toContain("private words");
    const other = fakeSegment("mtg_" + "z".repeat(20) + "-0", 0, "other room");
    await expect(gateway.heal(null, { ...saved, transcript: [other, ...saved.transcript] })).rejects.toMatchObject({ code: ERRORS.invalid });
    expect(onlyNote(notes).text).not.toContain("other room");
  });

  test("a checkpoint whose transcript names another meeting writes no note, fresh or appended", async () => {
    const notes = bucket();
    const gateway = writerOver(notes) as unknown as {
      checkpoint: (to: null, session: MeetingSession, previous: unknown) => Promise<unknown>;
    };
    const foreignId = `mtg_${"z".repeat(20)}`;

    // A clean first save writes the note, as it does today.
    const mine = recording([fakeSegment("mtg_abcdefghjkmnpqrstv-0", 0, "mine so far")]);
    const first = (await gateway.checkpoint(null, mine, null)) as { path: string; title: string };
    expect(notes.writes()).toBe(1);

    // The same meeting, now carrying a segment that names another one.
    const contaminated = recording([
      ...mine.transcript,
      fakeSegment(`${foreignId}-0`, 20_000, "spoken in a different room"),
    ]);
    const failure = await gateway.checkpoint(null, contaminated, first).catch((error: unknown) => error);
    expect((failure as { code: string }).code).toBe(ERRORS.invalid);
    expect((failure as { message: string }).message).toBe(MEETING_WRITE_SENTENCES.contaminatedTranscript);
    expect(notes.writes()).toBe(1);
    expect(notes.notes.get(first.path)!.text).not.toContain("spoken in a different room");

    // On a fresh path, nothing is created at all.
    const fresh = bucket();
    const freshGateway = writerOver(fresh) as unknown as typeof gateway;
    await freshGateway.checkpoint(null, contaminated, null).catch(() => undefined);
    expect(fresh.writes()).toBe(0);
    expect(fresh.notes.size).toBe(0);
  });
});
