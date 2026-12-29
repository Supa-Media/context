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
 * On 2026-11-30 thirty-seven minutes of a meeting lived only in one browser
 * tab's storage, and came back only because somebody copied them out by hand.
 * Two guards make that a minute at most: the note is written while the
 * meeting records and added to about once a minute, and a finished meeting
 * this device holds is checked against its note the next time the app opens.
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

    // Within the minute: nothing more is written.
    tab.recorder.emit(fakeSegment("seg-2", 20_000, "we need to run a pass"));
    tab.clock.advance(20_000);
    await settle();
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
