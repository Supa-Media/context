import { expect, test } from "@jest/globals";
import { renderMeetingNote } from "@context/meetings/note";
import { fakeSegment } from "../features/meetings/capture/fake";
import { parseCheckpoint } from "../features/meetings/checkpoint";
import { asGatewayError } from "../features/meetings/writeRefusals";
import { createNoteSplicer } from "../features/meetings/noteSplice";
import { liveBatch, liveReceipt, receiptHolds } from "../features/meetings/liveReceipt";
import { PROTOCOL_VERSION, type MeetingSession } from "../features/meetings/protocol";
import { seedSession } from "../features/meetings/session";

const a = fakeSegment("a", 0, "opening");
const b = fakeSegment("b", 2000, "private");
const c = fakeSegment("c", 4000, "last");
const session: MeetingSession = {
  ...seedSession({ id: "mtg_abcdefghjkmnpqrstv", version: PROTOCOL_VERSION, title: "Review",
    startedAt: "2026-09-05T18:50:00.000Z", source: { kind: "in-person" },
    device: { platform: "ios", name: "phone" }, transcription: "on-device" }),
  state: "recording", recordedMs: 20000, transcript: [a, b, c],
};
const first = { ...session, transcript: [a] };
const legacy = { path: "meetings/review.md", title: "Review" };
const known = { ...legacy, segmentIds: [a.id], segmentWords: [a.text] };

test("receipt holds no transcript, local checkpoint keeps revisions and the finished note drops the receipt", () => {
  expect(parseCheckpoint(known)).toEqual(known);
  const raw = renderMeetingNote(first);
  const note = liveReceipt(raw, first);
  expect(note.split("---")[1]).not.toContain("opening");
  expect(liveReceipt(note, first, true)).toBe(raw);
});

test("an earlier header cannot certify a redacted grouped batch after a lost response", () => {
  const text = liveReceipt(renderMeetingNote({ ...session, transcript: [a, c] }), first);
  expect(() => liveBatch(text, session, known)).toThrow(/different copy/);
  expect(() => liveBatch(renderMeetingNote({ ...session, transcript: [a, c] }), session, legacy)).toThrow();
});

test("a legacy prefix can receive proven later speech", () => {
  const longer = { ...first, transcript: [a, fakeSegment("tail", 90000, "later")] };
  expect(liveBatch(renderMeetingNote(first), longer, legacy)?.session.transcript).toEqual(longer.transcript);
});

test("a revision with no known original remains local", () => {
  const note = liveReceipt(renderMeetingNote(first), first);
  const revised = { ...first, transcript: [{ ...a, text: "revised" }] };
  expect(() => liveBatch(note, revised, null)).toThrow();
  expect(() => liveBatch(note, revised, known)).toThrow();
  expect(() => liveBatch(note, session, known)).toThrow();
  const landed = liveReceipt(renderMeetingNote(revised), revised);
  expect(liveBatch(landed, revised, known)?.session.transcript).toEqual([]);
  expect(liveBatch(note, revised, known, true)?.session.transcript).toEqual(revised.transcript);
});

test("missing headings are not machine transcripts, even with an open fence", () => {
  const note = liveReceipt(renderMeetingNote(first).split("## Transcript")[0]!, first);
  expect(() => liveBatch(note, { ...session, notes: "```js" }, known, true)).toThrow();
});

test("a late flag is added once, including within a saved turn", () => {
  const marked = { ...first, flags: [{ at: 1000, label: "private" }] };
  const note = liveReceipt(renderMeetingNote(first), first);
  expect(liveBatch(note, marked, known, true)?.session.flags).toEqual(marked.flags);
  const acknowledged = { ...known, flagOffsets: [1000] };
  expect(parseCheckpoint(acknowledged)).toEqual(acknowledged);
  expect(() => liveBatch(note, marked, acknowledged, true)).toThrow();
  const done = liveReceipt(renderMeetingNote(marked), marked);
  expect(liveBatch(done, marked, known)?.session.flags).toEqual([]);
});

const trying = { workspaceId: "ws-1", etag: "c2.note.1", text: "sent", segmentIds: [a.id, b.id], segmentWords: [a.text, b.text], flagOffsets: [] };

test("an unanswered save survives the device, and one that cannot be read still unsettles the last", () => {
  expect(parseCheckpoint({ ...known, settled: true })).toEqual({ ...known, settled: true });
  expect(parseCheckpoint({ ...known, trying })).toEqual({ ...known, trying });
  expect(parseCheckpoint({ ...known, settled: true, trying })).toEqual({ ...known, trying });
  expect(parseCheckpoint({ ...known, settled: true, trying: { workspaceId: 4 } })).toEqual(known);
});

test("a save sent to one workspace is never sent again to another", async () => {
  const sent: string[] = [];
  const { settle } = createNoteSplicer({
    readNote: async ({ workspaceId }) => { sent.push(workspaceId); throw Error("not asked"); },
    writeNote: async ({ workspaceId, path }) => { sent.push(workspaceId); return { path }; },
    workspaceFor: () => "ws-2", now: () => "2026-09-05T19:00:00.000Z", pathFor: () => legacy.path,
    codeOf: () => "UNKNOWN", asGatewayError,
  });
  expect(await settle("ws-2", session, { ...known, trying })).toEqual(known);
  expect(sent).toEqual([]);
});

test("a receipt answers for a save only when it names every phrase and every mark", () => {
  const flagged = { ...first, flags: [{ at: 1000 }] } as MeetingSession;
  const note = liveReceipt(renderMeetingNote(flagged), flagged);
  expect(receiptHolds(note, session, { segmentIds: [a.id], flagOffsets: [1000] })).toBe(true);
  expect(receiptHolds(note, session, { segmentIds: [a.id, b.id], flagOffsets: [1000] })).toBe(false);
  expect(receiptHolds(note, session, { segmentIds: [a.id], flagOffsets: [1000, 2000] })).toBe(false);
  expect(receiptHolds(renderMeetingNote(flagged), session, { segmentIds: [], flagOffsets: [] })).toBe(false);
});
