/**
 * The splice scan's counts (`scan/splicedCounts.js`): each of the four kinds of note the gateway rebuilt whole is
 * recognised by its own shape, a whole one counts nothing, and a spliced one counts to the precision its shape allows.
 * The notes here are the real writers' own output, spliced the way the Dec 1 merge spliced them.
 *
 * ## Sabotage record
 *
 * Counting a table row whole without checking its votes cell (`votesRead`) fails "a spliced vote counts one line":
 * "@ed@seyi" passes as a vote. Treating every front matter as parsing (`fieldsParse` answering true) fails the
 * meeting note's front-matter test; the capture's is caught by its quoted fields as well.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { nextFile } from "../../../packages/shared/src/activity.cjs";
import { renderMeetingNote } from "../../../packages/meetings/src/note.js";
import { applyLog, createSession } from "../../../packages/meetings/src/session.js";
import { renderEncryptedNote } from "../src/encryption/format.js";
import { renderResponsesFile } from "../src/forms/render.js";
import { COUNT_KEYS, addCounts, countNote, emptyCounts } from "../src/scan/splicedCounts.js";
import { writeInboxCapture } from "../src/ingestion/inboxRoute.js";

const counted = (...texts) => texts.reduce((counts, text) => countNote(counts, text, "full"), emptyCounts());

function activityFile() {
  let text = "";
  for (const [index, path] of ["inbox/a.md", "projects/b.md", "areas/c.md"].entries()) {
    text = nextFile(text, {
      action: "create_note",
      paths: [path],
      details: {},
      at: `2026-12-01T1${index}:00:00.000Z`,
      actor: { name: `@p${index}`, client: "Claude" },
    }).text;
  }
  return text;
}

const TABLE = { id: "requests", layout: "table", votes: "named", fields: [{ name: "title", type: "line" }] };
const SECTIONS = { id: "bugs", layout: "sections", votes: "named", fields: [{ name: "summary", type: "line" }] };
const response = (id, votes) => ({ id, by: "@dan", at: "2026-12-02T03:56Z", values: { title: "both votes count", summary: "it broke" }, votes });

function meetingNote() {
  const at = (minutes) => new Date(Date.parse("2026-03-04T09:00:00.000Z") + minutes * 60_000).toISOString();
  const session = applyLog(
    createSession({ id: "mtg_2b3c4d5e6f7g8h9jkmnp", title: "Standup", startedAt: at(0), transcription: "cloud", device: { platform: "web", name: "Browser" } }),
    [{ type: "start", at: at(0) }, { type: "end", at: at(5) }],
  );
  return renderMeetingNote({ ...session, state: "complete" }, { now: at(6) });
}

async function captureNote() {
  const objects = new Map();
  const store = {
    capabilities: {},
    async get(key) {
      const text = objects.get(key);
      return text === undefined ? null : { etag: "e", text: async () => text };
    },
    async head(key) {
      return objects.has(key) ? { etag: "e" } : null;
    },
    async put(key, value) {
      objects.set(key, String(value));
      return { etag: "e" };
    },
    async list() {
      return { objects: [], truncated: false };
    },
  };
  await writeInboxCapture(store, { title: "Standup", source: "granola", externalId: "m-1", sourceUrl: "https://example.com/m/1", text: "Decisions: ship it." });
  return [...objects.values()].find((text) => text.startsWith("---"));
}

test("whole notes of every kind count as read and spliced nowhere", async () => {
  const counts = counted(
    activityFile(),
    renderResponsesFile(TABLE, [response("r-00000001", ["@ed", "@seyi"]), response("r-00000002", [])]),
    renderResponsesFile(SECTIONS, [response("r-00000003", ["@ed"])]),
    meetingNote(),
    await captureNote(),
    "# A person's own note\n\nNothing generated here.\n",
  );
  assert.deepEqual(counts, {
    ...emptyCounts(),
    notesRead: 6,
    activityFiles: 1,
    formFiles: 2,
    meetingNotes: 1,
    captures: 1,
  });
});

test("the activity scope, the default, counts activity.md alone and passes every other kind over", async () => {
  const notes = [
    activityFile(),
    renderResponsesFile(TABLE, [response("r-00000001", ["@ed", "@seyi"])]),
    meetingNote(),
    await captureNote(),
  ];
  for (const counts of [
    notes.reduce((into, text) => countNote(into, text), emptyCounts()),
    notes.reduce((into, text) => countNote(into, text, "activity"), emptyCounts()),
  ]) {
    assert.deepEqual(counts, { ...emptyCounts(), notesRead: 4, activityFiles: 1 });
  }
});

test("a spliced activity line counts one, exactly", () => {
  const whole = activityFile();
  // The Dec 1 shape: two rewrites of one line interleaved inside its machine copy.
  const spliced = whole.replace(/"at":"2026-12-01T11:00:00.000Z"/, '"at":"2026-12-01T1dware1:00:0sor0.000Z"');
  assert.notEqual(spliced, whole);
  assert.equal(counted(spliced).activitySplicedLines, 1);
  assert.equal(counted(whole).activitySplicedLines, 0);
});

test("a spliced vote counts one line, in either layout", () => {
  const table = renderResponsesFile(TABLE, [response("r-00000001", ["@ed@seyi"]), response("r-00000002", ["@ed"])]);
  assert.equal(counted(table).formSplicedLines, 1, "\"@ed@seyi\" is not a vote");
  const sections = renderResponsesFile(SECTIONS, [response("r-00000003", ["@ed@seyi"])]);
  assert.equal(counted(sections).formSplicedLines, 1);
  const header = renderResponsesFile(SECTIONS, [response("r-00000003", [])]).replace("r-00000003", "r-0000r-00000040003");
  assert.equal(counted(header).formSplicedLines, 1, "a response header whose id was spliced");
});

test("a meeting note whose front matter no longer parses counts as broken", () => {
  const whole = meetingNote();
  const broken = whole.replace(/\nmeeting-id: /, "\nmeeting-id: mtg_2b3c\ntitle mtg_");
  assert.equal(counted(whole).meetingBrokenFrontMatter, 0);
  const counts = counted(broken);
  assert.equal(counts.meetingNotes, 1);
  assert.equal(counts.meetingBrokenFrontMatter, 1);
});

test("an inbox capture whose quoted field was spliced counts as broken", async () => {
  const whole = await captureNote();
  const broken = whole.replace(/source: "granola"/, 'source: "gran"ola"');
  assert.equal(counted(whole).captureBrokenFrontMatter, 0);
  assert.equal(counted(broken).captureBrokenFrontMatter, 1);
});

test("a sealed note is never opened, only counted as skipped", () => {
  // An envelope whose text merely looks like an activity file inside: it is still skipped, not read.
  const sealed = renderEncryptedNote({ v: 1, alg: "x", kid: "k", iv: "AAAA", ct: "<!-- BEGIN CONTEXT ACTIVITY -->" });
  const counts = counted(sealed);
  assert.equal(counts.sealedSkipped, 1);
  assert.deepEqual({ ...counts, notesRead: 0, sealedSkipped: 0 }, emptyCounts());
});

test("counts are integers under fixed keys, and add key by key", () => {
  const sum = addCounts(emptyCounts(), counted("# note\n"));
  assert.deepEqual(Object.keys(sum), [...COUNT_KEYS]);
  assert.ok(Object.values(sum).every((value) => Number.isInteger(value) && value >= 0));
});
