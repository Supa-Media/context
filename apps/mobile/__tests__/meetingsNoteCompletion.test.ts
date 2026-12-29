import { describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { createConvexGateway } from "../features/meetings/convexGateway";
import { ERRORS, PROTOCOL_VERSION, type MeetingSession } from "../features/meetings/protocol";
import { seedSession } from "../features/meetings/session";
import { parseMeetingNote, renderMeetingNote } from "@context/meetings/note";

/**
 * A FINALIZE THAT MEETS ITS OWN NOTE, AND THE NOTE IS SHORTER.
 *
 * The phone's writer is create-only, so a second finalize of one meeting is
 * refused with `CONFLICT` at the meeting's own path, and that used to be the
 * whole answer: "it is this meeting's note, from a write whose answer was
 * lost". On 2026-11-30 it was this meeting's note filed by another tab after
 * two minutes, and the recording tab's thirty-seven more were written nowhere.
 * Now the writer reads the note and splices in what it lacks.
 *
 * ## Sabotage record
 *
 *   `completeInto` not called on `CONFLICT`                       2 of 4 fail
 *   written without `expectedEtag`                               2 of 4 fail
 */

const STARTED = "2026-12-01T01:13:48.000Z";
const ID = "mtg_14twka755dv2t3vy0wpy";

function segment(id: string, startMs: number, text: string) {
  return { id: `${ID}:${id}`, startMs, endMs: startMs + 4000, text, speaker: null, confidence: null, channel: "mic" as const };
}

function whole(): MeetingSession {
  return {
    ...seedSession({
      id: ID,
      version: PROTOCOL_VERSION,
      title: "Untitled meeting",
      startedAt: STARTED,
      source: { kind: "unknown" },
      device: { platform: "web", name: "a browser" },
      transcription: "cloud",
    }),
    state: "finalizing",
    endedAt: "2026-12-01T01:52:48.000Z",
    recordedMs: 39 * 60_000,
    transcript: [
      segment("a", 0, "what are some things we want to test"),
      segment("b", 86_000, "we need to run a pass"),
      segment("c", 20 * 60_000, "ship it on Monday"),
    ],
  } as MeetingSession;
}

/** A bucket of notes by path, with an etag that moves on every write. */
function bucket() {
  const notes = new Map<string, { text: string; version: number }>();
  const writes: Array<{ path: string; expectedEtag?: string }> = [];
  const refuse = (code: string) => new ConvexError({ code, message: "server prose" });
  return {
    notes,
    writes,
    readNote: async ({ path }: { workspaceId: string; path: string }) => {
      const note = notes.get(path);
      if (note === undefined) throw refuse("FILE_NOT_FOUND");
      return { path, text: note.text, etag: `v${note.version}` };
    },
    writeNote: async ({ path, text, expectedEtag }: { workspaceId: string; path: string; text: string; expectedEtag?: string }) => {
      writes.push({ path, expectedEtag });
      const note = notes.get(path);
      if (note !== undefined && expectedEtag !== `v${note.version}`) throw refuse("CONFLICT");
      notes.set(path, { text, version: (note?.version ?? 0) + 1 });
      return { path };
    },
  };
}

function writer(store = bucket()) {
  const gateway = createConvexGateway({
    writeNote: store.writeNote,
    readNote: store.readNote,
    resolveWorkspaceId: () => "ws-1",
    now: () => "2026-12-01T01:54:00.000Z",
  });
  return { gateway, store };
}

describe("a finalize that meets its own shorter note", () => {
  test("the words the note lacks are added to it", async () => {
    const { gateway, store } = writer();
    // Another tab filed the first two minutes.
    const early = { ...whole(), transcript: whole().transcript.slice(0, 2), endedAt: "2026-12-01T01:15:42.000Z", recordedMs: 114_000 };
    const first = await gateway.finalize(null, early);
    const path = first.notePath!;

    const ack = await gateway.finalize(null, whole());
    expect(ack.notePath).toBe(path);
    const parsed = parseMeetingNote(store.notes.get(path)!.text);
    expect(parsed.transcript).toContain("ship it on Monday");
    expect(parsed.transcript).toContain("we need to run a pass");
    expect(parsed.frontmatter.duration).toBe("39m");
  });

  test("it is written over the version that was read", async () => {
    const { gateway, store } = writer();
    const early = { ...whole(), endedAt: "2026-12-01T01:14:00.000Z", recordedMs: 30_000, transcript: whole().transcript.slice(0, 1) };
    await gateway.finalize(null, early);
    await gateway.finalize(null, whole());
    expect(store.writes.at(-1)!.expectedEtag).toBe("v1");
  });

  test("a retry of the same meeting writes nothing more", async () => {
    const { gateway, store } = writer();
    await gateway.finalize(null, whole());
    const before = store.writes.length;
    await gateway.finalize(null, whole());
    // One create attempt refused, and no splice.
    expect(store.writes.length).toBe(before + 1);
  });

  test("an earlier stop proves only later audio even when the clock includes a pause", async () => {
    const { gateway, store } = writer();
    const session = { ...whole(), notes: "visible\nprivate" };
    const early = { ...session, transcript: session.transcript.slice(0, 2), endedAt: "2026-12-01T01:40:00.000Z", recordedMs: 114_000 };
    const path = (await gateway.finalize(null, early)).notePath!;
    const edited = renderMeetingNote({ ...early, notes: "visible", state: "complete", transcript: early.transcript.slice(0, 1) });
    store.notes.set(path, { text: edited, version: 4 });
    await expect(gateway.checkpoint!(null, { ...session, state: "paused" }, { path, title: session.title })).rejects.toThrow();
    await expect(gateway.finalize(null, session)).rejects.toThrow(/different copy/);
    expect(store.notes.get(path)!.text).toBe(edited);
    await gateway.finalize(null, { ...session, notes: "visible", transcript: [session.transcript[0]!, session.transcript[2]!] });
    const result = store.notes.get(path)!.text;
    expect(result).not.toContain("we need to run a pass");
    expect(result).not.toContain("private");
    expect(result).toContain("ship it on Monday");
  });

  test("a retry never restores removed speech or typed notes at the same end time", async () => {
    const { gateway, store } = writer();
    const session = { ...whole(), recordedMs: 2341000, notes: "private typed line" };
    const path = (await gateway.finalize(null, session)).notePath!;
    for (const transcript of [session.transcript.slice(0, 1), []]) {
      const edited = renderMeetingNote({ ...session, state: "complete", notes: "redacted", transcript });
      store.notes.set(path, { text: edited, version: 9 });
      await expect(gateway.finalize(null, session)).rejects.toThrow(/different copy/);
      expect(store.notes.get(path)!.text).toBe(edited);
    }
  });

  test("an earlier notes-only file can receive speech without treating user headings as clocks", async () => {
    const { gateway, store } = writer();
    const session = { ...whole(), transcript: whole().transcript.slice(1), notes: "intro\n## Transcript\n**[50:00] Speaker** — example" };
    const first = await gateway.finalize(null, { ...session, endedAt: "2026-12-01T01:14:00.000Z", recordedMs: 30_000, transcript: [] });
    await gateway.finalize(null, session);
    const note = store.notes.get(first.notePath!)!.text;
    expect(note).toContain("ship it on Monday");
    expect(note.match(/example/g)).toHaveLength(1);
  });

  test("another meeting's note at that path is left alone", async () => {
    const { gateway, store } = writer();
    const first = await gateway.finalize(null, whole());
    const path = first.notePath!;
    const stranger = renderMeetingNote({ ...whole(), id: "mtg_00000000000000000000", state: "complete", notePath: path, transcript: [] }, { now: "x" });
    store.notes.set(path, { text: stranger, version: 9 });
    await expect(gateway.finalize(null, whole())).rejects.toThrow();
    const local = { ...whole(), notePath: path, state: "complete" as const };
    await expect(gateway.heal!(null, local)).resolves.toBe(false);
    expect(await gateway.checkpoint!(null, whole(), { path, title: local.title })).toBeNull();
    expect(store.notes.get(path)!.text).toBe(stranger);
    store.notes.delete(path);
    await expect(gateway.heal!(null, local)).resolves.toBe(false);
  });
});

test("a stale Resume uses the clock in the latest version of the note", async () => {
  const { gateway, store } = writer();
  const first = { ...whole(), transcript: whole().transcript.slice(0, 1), recordedMs: 111_000 };
  const path = (await gateway.finalize(null, first)).notePath!;
  const later = { ...whole(), startedAt: "2026-12-01T02:00:00.000Z", endedAt: "2026-12-01T02:00:10.000Z",
    recordedMs: 10_000, transcript: [segment("later", 0, "latest")] };
  const previous = { path, meetingId: ID, offsetMs: 61_000, previousEndedAt: null, part: 3 };
  await gateway.finalize(null, later, previous);
  await gateway.finalize(null, later, previous);
  const result = parseMeetingNote(store.notes.get(path)!.text);
  expect(result.frontmatter["duration-ms"]).toEqual("121000");
  expect(result.transcript?.match(/latest/g)).toHaveLength(1);
  const original = store.notes.get(path)!.text;
  expect(await gateway.heal!(null, { ...first, state: "complete", notePath: path })).toBe(true);
  await expect(gateway.heal!(null, { ...whole(), state: "complete", notePath: path })).rejects.toThrow(/different copy/);
  await expect(gateway.finalize(null, whole())).rejects.toThrow(/different copy/);
  expect(store.notes.get(path)!.text).toBe(original);
});

test("a moved note during conflict is parked instead of automatically recreated", async () => {
  const store = bucket();
  const read = store.readNote;
  store.readNote = async input => {
    store.notes.delete(input.path);
    return read(input);
  };
  const { gateway } = writer(store);
  await gateway.finalize(null, whole());
  await expect(gateway.finalize(null, whole())).rejects.toMatchObject({ code: ERRORS.invalid });
  expect(store.notes.size).toEqual(0);
});

test("type fields with inline comments still identify the original note", async () => {
  const { gateway, store } = writer();
  const early = { ...whole(), recordedMs: 30000, transcript: whole().transcript.slice(0, 1) };
  const path = (await gateway.finalize(null, early)).notePath!;
  const annotated = store.notes.get(path)!.text.replace(/^type:.*$/gm, "$& # call");
  store.notes.set(path, { text: annotated, version: 2 });
  await gateway.finalize(null, whole());
  expect(store.notes.get(path)!.text).toContain("ship it on Monday");
});

test("do not broaden ownership to ambiguous meeting IDs during recovery", async () => {
  const { gateway, store } = writer();
  const path = (await gateway.finalize(null, whole())).notePath!;
  const edited = store.notes.get(path)!.text.replace(/^meeting-id:.*$/m, "$& # edited").replace("ship it on Monday", "");
  store.notes.set(path, { text: edited, version: 2 });
  expect(await gateway.heal!(null, { ...whole(), state: "complete", notePath: path })).toBe(false);
  expect(store.notes.get(path)!.text).toBe(edited);
});

test.each<[number, string, string, boolean]>([
  [100, "1m", "65000", false],
  [70, "1m", "", true],
  [100, "39 minutes", "", false],
])("repair respects elapsed %s, duration %s and prior precision %s", async (elapsed, duration, exact, recover) => {
  const { gateway, store } = writer();
  const session = whole();
  const early = { ...session, recordedMs: elapsed * 1000, endedAt: new Date(Date.parse(STARTED) + elapsed * 1000).toISOString(),
    transcript: session.transcript.slice(0, 1) };
  const path = (await gateway.finalize(null, early)).notePath!;
  const edited = store.notes.get(path)!.text.replace(/^duration-ms:.*\n/m, exact ? 'duration-ms: "' + exact + '"\n' : "")
    .replace(/^duration:.*$/m, 'duration: "' + duration + '"');
  store.notes.set(path, { text: edited, version: 3 });
  if (!recover) await expect(gateway.finalize(null, session)).rejects.toThrow(/different copy/);
  else await gateway.finalize(null, session);
  expect(store.notes.get(path)!.text.includes("we need to run a pass")).toBe(recover);
});

test("a pause and a visible later clock do not add another minute to the cutoff", async () => {
  const { gateway, store } = writer();
  const session = whole();
  const early = { ...session, recordedMs: 100000, transcript: session.transcript.slice(0, 2) };
  const path = (await gateway.finalize(null, early)).notePath!;
  store.notes.set(path, { text: store.notes.get(path)!.text.replace(/^duration-ms:.*\n/m, ""), version: 3 });
  await gateway.finalize(null, { ...session, transcript: [...early.transcript, segment("later", 130000, "later turn")] });
  expect(store.notes.get(path)!.text).toContain("later turn");
});

test.each(["typed", "paused"])("retain the local copy for ambiguous %s additions", async kind => {
  const { gateway, store } = writer();
  const session = whole();
  const early = { ...session, recordedMs: 65000, notes: "agenda",
    endedAt: new Date(Date.parse(STARTED) + 125000).toISOString(), transcript: session.transcript.slice(0, 1) };
  const path = (await gateway.finalize(null, early)).notePath!;
  const before = store.notes.get(path)!.text;
  const longer = kind === "typed" ? { ...session, notes: "agenda\nnext steps", transcript: early.transcript }
    : { ...session, notes: "agenda" };
  await expect(gateway.finalize(null, longer)).rejects.toThrow(/different copy/);
  expect(store.notes.get(path)!.text).toBe(before);
});

test("a legacy duration rounded up to a minute cannot hide new speech", async () => {
  const { gateway, store } = writer();
  const early = { ...whole(), recordedMs: 59600, endedAt: new Date(Date.parse(STARTED) + 59600).toISOString(),
    transcript: whole().transcript.slice(0, 1) };
  const path = (await gateway.finalize(null, early)).notePath!;
  const legacy = store.notes.get(path)!.text.replace(/^duration-ms:.*\n/m, "");
  store.notes.set(path, { text: legacy, version: 3 });
  const transcript = [...early.transcript, segment("late", 59800, "late"), whole().transcript[2]!];
  await expect(gateway.finalize(null, { ...whole(), transcript })).rejects.toThrow(/different copy/);
  expect(store.notes.get(path)!.text).toBe(legacy);
});

test("typing after a lost final response cannot be acknowledged by matching clocks", async () => {
  const { gateway, store } = writer();
  const path = (await gateway.finalize(null, whole())).notePath!;
  const longer = { ...whole(), notes: "new decision" };
  await expect(gateway.finalize(null, longer)).rejects.toThrow(/different copy/);
  await expect(gateway.heal!(null, { ...longer, state: "complete", notePath: path })).rejects.toThrow(/different copy/);
  expect(store.notes.get(path)!.text).not.toContain("new decision");
});

test("a delayed phrase before an early stop cannot be silently dropped", async () => {
  const { gateway, store } = writer();
  const early = { ...whole(), recordedMs: 114000, transcript: whole().transcript.slice(0, 1),
    endedAt: new Date(Date.parse(STARTED) + 114000).toISOString() };
  const path = (await gateway.finalize(null, early)).notePath!;
  const before = store.notes.get(path)!.text;
  const transcript = [...early.transcript, segment("late", 50000, "new phrase"), whole().transcript[2]!];
  await expect(gateway.finalize(null, { ...whole(), transcript })).rejects.toThrow(/different copy/);
  expect(store.notes.get(path)!.text).toBe(before);
});
