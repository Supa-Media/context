/**
 * A note or folder moved in a keyed workspace (`docs/decisions/storage-and-credentials/notes-by-id.md`): the gateway asks
 * the workspace's object for a row move and writes no bytes, and a workspace that is not keyed moves the old way.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the `startKeyedNoteMove` call in `toolMoveNote` and the keyed case copies bytes;
 *  - answer `null` from a keyed refusal and the refused case moves the frozen copy;
 *  - drop the `keyedLayout` gate and the old-layout case asks the object;
 *  - pass a collaboration etag through unexchanged and the c2 cases ask with it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toolMoveNote } from "../src/tools/moves/note.js";
import { toolMoveFolder } from "../src/tools/moves/folder.js";
import { toolArchiveNote } from "../src/tools/moves/archive.js";
import { toolMoveNotes } from "../src/tools/moves/notes.js";
import { readDocument as readCollaborationDocument } from "@context/collaboration";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";
import { movedByObject } from "./movedByObject.mjs";

/** A bucket fake with the methods a note move reads and writes. */
function bucket(files) {
  const objects = new Map(Object.entries(files));
  const writes = [];
  let counter = 0;
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async head(key) {
      const value = objects.get(key);
      return value === undefined ? null : { etag: value.etag, size: value.body.length };
    },
    async get(key) {
      const value = objects.get(key);
      if (!value) return null;
      return {
        etag: value.etag,
        httpMetadata: {},
        text: async () => value.body,
        arrayBuffer: async () => new TextEncoder().encode(value.body).buffer,
      };
    },
    async put(key, body, options = {}) {
      writes.push(["put", key]);
      if (options.onlyIf?.absent && objects.has(key)) return null;
      const text = typeof body === "string" ? body : new TextDecoder().decode(body);
      const etag = `e${++counter}`;
      objects.set(key, { body: text, etag });
      return { etag };
    },
    async delete(key) {
      writes.push(["delete", key]);
      objects.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).sort().map((key) => ({ key })), truncated: false };
    },
  };
  return { store: withServedTree(store), objects, writes };
}

/** The writes that touch note bytes: not the activity record (`.context/audit/`, `activity.md`). */
function noteWrites(writes) {
  return writes.filter(([, key]) => !key.startsWith(".context/") && key !== "activity.md");
}

/** The object's answer to a move it made; an archive's destination is its own to say. */
const landed = ({ from, to, archive }) => {
  const at = to ?? `${archive.root}/${from}`;
  return { ok: true, from, to: at, files: [{ from, to: at }] };
};

/**
 * A store with the object's answer to a move, recording what it was asked. The access rows sit behind it as they do in
 * a session (`withPrivacyAuthority`): a move the old way writes its row through `setAccess`, and the rows the gateway
 * judges by are the ones it wrote.
 */
function keyed(files, answer = landed, { keyedLayout = true } = {}) {
  const made = bucket(files);
  made.store.keyedLayout = keyedLayout;
  const notes = [];
  let version = 1;
  const authority = {
    rules: { etag: "rows-1", accessVersion: version, folders: [], notes },
    async setAccess(change) {
      version += 1;
      const others = notes.filter((note) => note.path !== change.path);
      notes.splice(0, notes.length, ...others, ...(change.base === "inherit" ? [] : [{ path: change.path, visibility: change.base }]));
      return { ok: true, version };
    },
  };
  made.store = withPrivacyAuthority(made.store, authority);
  return { ...made, ...movedByObject(made.store, async (body) => (typeof answer === "function" ? answer(body) : answer)) };
}

test("a keyed note moves as a row change: the object is asked, no bytes are written", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } });

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md", "e1");

  assert.match(answer.content[0].text, /moved note: 1-projects\/a\.md → 2-areas\/a\.md/);
  assert.deepEqual(made.asked, [{ from: "1-projects/a.md", to: "2-areas/a.md", expectedEtag: "e1" }]);
  // Only the activity record is written; no note's bytes are copied, deleted or created.
  assert.deepEqual(noteWrites(made.writes), []);
  assert.ok(made.objects.has("1-projects/a.md"));
});

test("a keyed refusal is said to the caller, and the bytes are not moved the old way", async () => {
  const made = keyed(
    { "1-projects/a.md": { body: "# A\n", etag: "e1" } },
    { ok: false, code: "CHANGED" },
  );

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md", "stale");

  assert.match(answer.content[0].text, /^conflict: the note changed since you read it/);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a workspace whose layout is not keyed does not ask the object, and moves the old way", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } }, landed, { keyedLayout: false });

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md");

  assert.doesNotMatch(answer.content[0].text, /moved note: /);
  assert.deepEqual(made.asked, []);
  assert.ok(made.objects.has("2-areas/a.md"));
});

test("a keyed archive is a row change to the archive root, and copies no bytes", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } });
  // Without conditional delete the note is not read as a collaborative document, so its etag is the object's.
  made.store.capabilities.conditionalDelete = false;

  const rules = [{ prefix: "4-archive", vis: "team" }];
  const answer = await toolArchiveNote(made.store, "private", rules, new Map(), "1-projects/a.md", "e1");

  assert.match(answer.content[0].text, /^archived: 1-projects\/a\.md → 4-archive\/1-projects\/a\.md/);
  assert.equal(made.asked.length, 1);
  assert.equal(made.asked[0].from, "1-projects/a.md");
  assert.equal(made.asked[0].expectedEtag, "e1");
  assert.deepEqual(noteWrites(made.writes), []);
});

const TWO_NOTES = {
  "1-projects/a.md": { body: "# A\n", etag: "e1" },
  "1-projects/b.md": { body: "# B\n", etag: "e2" },
};
const TWO_MOVES = [
  { source: "1-projects/a.md", destination: "2-areas/a.md", expected_source_etag: "e1" },
  { source: "1-projects/b.md", destination: "2-areas/b.md", expected_source_etag: "e2" },
];

test("a keyed batch is one call to the object: every note moves as its row, with its version, and no bytes are written", async () => {
  const made = keyed(TWO_NOTES);

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);

  assert.match(answer.content[0].text, /^moved notes: 2\n- 1-projects\/a\.md → 2-areas\/a\.md\n- 1-projects\/b\.md → 2-areas\/b\.md/);
  assert.deepEqual(made.batches, [
    [
      { from: "1-projects/a.md", to: "2-areas/a.md", expectedEtag: "e1" },
      { from: "1-projects/b.md", to: "2-areas/b.md", expectedEtag: "e2" },
    ],
  ]);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a keyed batch the object refuses names the note, and no note moves", async () => {
  const made = keyed(TWO_NOTES, (move) => (move.from.endsWith("b.md") ? { ok: false, code: "TAKEN" } : landed(move)));

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);

  assert.match(answer.content[0].text, /^nothing was moved: 1-projects\/b\.md was refused \(conflict: destination already exists\)/);
  assert.equal(made.batches.length, 1);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a keyed batch still needs each note's version, and asks nothing without it", async () => {
  const made = keyed(TWO_NOTES);
  const unversioned = [{ source: "1-projects/a.md", destination: "2-areas/a.md" }];

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), unversioned, false);

  assert.match(answer.content[0].text, /expected_source_etag is required/);
  assert.deepEqual(made.batches, []);
});

test("a keyed batch's dry run still plans without asking the object", async () => {
  const made = keyed(TWO_NOTES);

  const planned = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, true);

  assert.match(planned.content[0].text, /preflight ok: 2 moves/);
  assert.deepEqual(made.batches, []);
});

test("a keyed folder reports the move without the copy that storage has not done", async () => {
  const made = keyed({ "1-projects/a/x.md": { body: "x", etag: "e1" } });

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), "1-projects/a", "2-areas/a", false);

  assert.match(answer.content[0].text, /moved folder: 1-projects\/a\/ → 2-areas\/a\/ \(1 objects\)/);
  assert.doesNotMatch(answer.content[0].text, /storage finishes copying/);
});

/*
  read_note hands out a note's collaboration etag (c2.…) once it has editing
  history, and the row holds the stored object's etag. Passed through, the two
  never matched, and every move or archive of such a note was refused as
  changed (production, 2026-10-16).
*/
test("a keyed move given read_note's collaboration etag asks with the stored version", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } });
  const { etag } = await readCollaborationDocument(made.store, "1-projects/a.md");
  assert.match(etag, /^c2\./);

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md", etag);

  assert.match(answer.content[0].text, /moved note/);
  assert.equal(made.asked[0].expectedEtag, "e1");
});

test("a keyed archive given read_note's collaboration etag asks with the stored version", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } });
  const { etag } = await readCollaborationDocument(made.store, "1-projects/a.md");
  const rules = [{ prefix: "4-archive", vis: "team" }];

  const answer = await toolArchiveNote(made.store, "private", rules, new Map(), "1-projects/a.md", etag);

  assert.match(answer.content[0].text, /^archived: 1-projects\/a\.md → 4-archive\/1-projects\/a\.md/);
  assert.equal(made.asked[0].expectedEtag, "e1");
});

test("a stale collaboration etag is a conflict, and the object is not asked", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } });
  await readCollaborationDocument(made.store, "1-projects/a.md");

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md", "c2.doc-stale.r0");

  assert.match(answer.content[0].text, /conflict/);
  assert.deepEqual(made.asked, []);
});

test("a keyed batch given collaboration etags asks with the stored versions", async () => {
  const made = keyed(TWO_NOTES);
  const a = (await readCollaborationDocument(made.store, "1-projects/a.md")).etag;
  const b = (await readCollaborationDocument(made.store, "1-projects/b.md")).etag;
  const moves = [
    { source: "1-projects/a.md", destination: "2-areas/a.md", expected_source_etag: a },
    { source: "1-projects/b.md", destination: "2-areas/b.md", expected_source_etag: b },
  ];

  await toolMoveNotes(made.store, "private", [], new Map(), moves, false);

  assert.deepEqual(made.batches[0].map((move) => move.expectedEtag), ["e1", "e2"]);
});

/**
 * A batch the object moved is recorded once, for every note in it, in one audit entry
 * naming all its paths with its count. One record per note re-wrote `activity.md` and asked the search indexes once a
 * note, and a housekeeping run that moved dozens of notes died before its log was written (@nora, 2026-11-09).
 * Sabotage: have `startObjectMoveBatch` settle each note on its own and this sees one entry per note.
 */
test("a batch is recorded once, with every note it moved", async () => {
  const made = keyed(TWO_NOTES);

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.notEqual(answer.isError, true, answer.content[0].text);
  const audits = made.writes.filter(([, key]) => key.startsWith(".context/audit/"));
  assert.equal(audits.length, 1, `one audit entry, got ${audits.length}`);
  const entry = JSON.parse(String(made.objects.get(audits[0][1])?.body ?? audits[0][2] ?? "{}"));
  assert.equal(entry.action, "move_notes");
  assert.deepEqual(entry.paths, ["1-projects/a.md", "2-areas/a.md", "1-projects/b.md", "2-areas/b.md"]);
  assert.equal(entry.details.count, 2);
});
