/**
 * A note or folder moved in a keyed workspace (`docs/decisions/storage-and-credentials/notes-by-id.md`):
 * the gateway asks the control plane for a row move and writes no bytes, and
 * a workspace that is not keyed yet moves the old way, as it always has.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the `startKeyedNoteMove` call in `toolMoveNote` and the keyed case copies bytes;
 *  - answer `null` from a keyed refusal and the refused case moves the frozen copy;
 *  - drop the `keyedLayout` gate and the old-layout case asks the control plane;
 *  - drop the etag from the control plane call and the stale-version case moves anyway;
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
import { CONTROL_PLANE_MOVE_BATCH_TIMEOUT_MS, CONTROL_PLANE_MOVE_TIMEOUT_MS, CONTROL_PLANE_TIMEOUT_MS } from "../src/controlPlane/client.js";
import { ControlPlaneError, createControlPlane } from "../src/controlPlane.js";

/** Each rearranging tool's own limit in ms (the values the gateway's move tools are cut to; the old source was Tex's `slowMoves.js`). */
const MOVE_TIMEOUTS = Object.freeze({ move_note: 45_000, move_notes: 60_000, move_folder: 60_000, archive_note: 45_000 });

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

/**
 * A store with the control plane's answer to a move, recording what it was asked. The access rows sit behind
 * it as they do in a session (`withPrivacyAuthority`): a move the old way writes its row through `setAccess`,
 * and the rows the gateway judges by are the ones it wrote.
 */
function keyed(files, answer, { keyedLayout = true } = {}) {
  const made = bucket(files);
  const asked = [];
  made.store.keyedLayout = keyedLayout;
  made.store.startQueuedMove = async (from, to, expectedEtag) => {
    asked.push({ from, to, expectedEtag });
    return typeof answer === "function" ? answer() : answer;
  };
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
  return { ...made, asked };
}

test("a keyed note moves as a row change: the control plane is asked, no bytes are written", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } }, { queued: true, count: 1, rowed: true });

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
    { queued: false, error: "CONFLICT", message: "That note changed somewhere else after this was asked for." },
  );

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md", "stale");

  assert.match(answer.content[0].text, /^conflict: That note changed somewhere else/);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a workspace whose layout is not keyed does not ask the control plane, and moves the old way", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } }, { queued: true, count: 1, rowed: true }, { keyedLayout: false });

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md");

  assert.doesNotMatch(answer.content[0].text, /moved note: /);
  assert.deepEqual(made.asked, []);
  assert.ok(made.objects.has("2-areas/a.md"));
});

test("a keyed layout whose flip has not started answers no move, and the note moves the old way", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } }, { queued: false });

  await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md");

  assert.equal(made.asked.length, 1);
  assert.ok(made.objects.has("2-areas/a.md"));
});

test("a keyed archive is a row change to the archive root, and copies no bytes", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } }, { queued: true, count: 1, rowed: true });
  // Without conditional delete the note is not read as a collaborative document, so its etag is the object's.
  made.store.capabilities.conditionalDelete = false;

  const rules = [{ prefix: "4-archive", vis: "team" }];
  const answer = await toolArchiveNote(made.store, "private", rules, new Map(), "1-projects/a.md", "e1");

  assert.match(answer.content[0].text, /moved note: 1-projects\/a\.md → 4-archive\//);
  assert.equal(made.asked.length, 1);
  assert.equal(made.asked[0].from, "1-projects/a.md");
  assert.equal(made.asked[0].expectedEtag, "e1");
  assert.deepEqual(noteWrites(made.writes), []);
});

/** A keyed store whose control plane answers a batch with `answer`, recording each batch it is asked. */
function keyedBatch(files, answer) {
  const made = keyed(files, { queued: false });
  const batches = [];
  made.store.startMoveBatch = async (moves) => {
    batches.push(moves);
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? answer(moves) : answer;
  };
  return { ...made, batches };
}

const TWO_NOTES = {
  "1-projects/a.md": { body: "# A\n", etag: "e1" },
  "1-projects/b.md": { body: "# B\n", etag: "e2" },
};
const TWO_MOVES = [
  { source: "1-projects/a.md", destination: "2-areas/a.md", expected_source_etag: "e1" },
  { source: "1-projects/b.md", destination: "2-areas/b.md", expected_source_etag: "e2" },
];

test("a keyed batch is one control-plane call: every note moves as its row, and no bytes are written", async () => {
  const made = keyedBatch(TWO_NOTES, (moves) => ({ ok: true, moves: moves.map(({ from, to }) => ({ from, to })) }));

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);

  assert.match(answer.content[0].text, /moved notes: 2/);
  assert.deepEqual(made.batches, [
    [
      { from: "1-projects/a.md", to: "2-areas/a.md", expectedEtag: "e1" },
      { from: "1-projects/b.md", to: "2-areas/b.md", expectedEtag: "e2" },
    ],
  ]);
  assert.deepEqual(noteWrites(made.writes), []);
  assert.ok(made.objects.has("1-projects/a.md") && made.objects.has("1-projects/b.md"));
});

test("a keyed batch the control plane refuses is said to the caller, and no note moves", async () => {
  const made = keyedBatch(TWO_NOTES, {
    ok: false,
    error: "DESTINATION_EXISTS",
    message: "Something already exists at 2-areas/b.md.",
  });

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);

  assert.match(answer.content[0].text, /^conflict: Something already exists at 2-areas\/b\.md/);
  assert.equal(made.batches.length, 1);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a keyed batch that cannot reach the control plane is refused, and no note moves", async () => {
  const made = keyedBatch(TWO_NOTES, new Error("network"));

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);

  assert.match(answer.content[0].text, /could not start the moves right now/);
  assert.deepEqual(noteWrites(made.writes), []);
});

/**
 * A batch's rows are planned, judged and moved before the control plane
 * answers, so a batch of 20 outlasted the 8-second lookup wait and every
 * housekeeping move on a crowded folder came back "could not start the moves
 * right now" (2026-10-26). The batch waits longer, still inside move_notes'
 * own limit, and a batch it gave up on is told as maybe landed.
 */
test("a keyed batch waits longer than a lookup, and one the gateway gave up on is told as maybe landed", async () => {
  const timeouts = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => {
    timeouts.push(ms);
    return realSetTimeout(fn, 0, ...rest);
  };
  const hang = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });
  const env = { CONTROL_PLANE_URL: "https://control-plane.example.test", GATEWAY_SECRET: "s".repeat(32) };
  let error = null;
  try {
    await createControlPlane(env, { fetchImpl: hang }).startMoveBatch("cat_token", "ws_moves", [{ from: "a.md", to: "b/a.md" }]);
  } catch (caught) {
    error = caught;
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.ok(timeouts.includes(CONTROL_PLANE_MOVE_BATCH_TIMEOUT_MS));
  assert.ok(CONTROL_PLANE_MOVE_BATCH_TIMEOUT_MS > CONTROL_PLANE_TIMEOUT_MS && CONTROL_PLANE_MOVE_BATCH_TIMEOUT_MS < MOVE_TIMEOUTS.move_notes);
  assert.ok(error instanceof ControlPlaneError && error.reason === "timed out");

  const made = keyedBatch(TWO_NOTES, error);
  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);
  assert.match(answer.content[0].text, /may still finish; list the folder before sending any of them again/);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a keyed batch still needs each note's version, and asks nothing without it", async () => {
  const made = keyedBatch(TWO_NOTES, { ok: true, moves: [] });
  const unversioned = [{ source: "1-projects/a.md", destination: "2-areas/a.md" }];

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), unversioned, false);

  assert.match(answer.content[0].text, /expected_source_etag is required/);
  assert.deepEqual(made.batches, []);
});

test("a keyed batch's dry run still plans without asking the control plane", async () => {
  const made = keyedBatch(TWO_NOTES, { ok: true, moves: [] });

  const planned = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, true);

  assert.match(planned.content[0].text, /preflight ok: 2 moves/);
  assert.deepEqual(made.batches, []);
});

test("a keyed folder reports the move without the copy that storage has not done", async () => {
  const made = keyed({ "1-projects/a/x.md": { body: "x", etag: "e1" } }, { queued: true, count: 1, rowed: true });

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
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } }, { queued: true, count: 1, rowed: true });
  const { etag } = await readCollaborationDocument(made.store, "1-projects/a.md");
  assert.match(etag, /^c2\./);

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md", etag);

  assert.match(answer.content[0].text, /moved note/);
  assert.equal(made.asked[0].expectedEtag, "e1");
});

test("a keyed archive given read_note's collaboration etag asks with the stored version", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } }, { queued: true, count: 1, rowed: true });
  const { etag } = await readCollaborationDocument(made.store, "1-projects/a.md");
  const rules = [{ prefix: "4-archive", vis: "team" }];

  const answer = await toolArchiveNote(made.store, "private", rules, new Map(), "1-projects/a.md", etag);

  assert.match(answer.content[0].text, /moved note: 1-projects\/a\.md → 4-archive\//);
  assert.equal(made.asked[0].expectedEtag, "e1");
});

test("a stale collaboration etag is a conflict, and the control plane is not asked", async () => {
  const made = keyed({ "1-projects/a.md": { body: "# A\n", etag: "e1" } }, { queued: true, count: 1, rowed: true });
  await readCollaborationDocument(made.store, "1-projects/a.md");

  const answer = await toolMoveNote(made.store, "private", [], new Map(), "1-projects/a.md", "2-areas/a.md", "c2.doc-stale.r0");

  assert.match(answer.content[0].text, /conflict/);
  assert.deepEqual(made.asked, []);
});

test("a keyed batch given collaboration etags asks with the stored versions", async () => {
  const made = keyedBatch(TWO_NOTES, (moves) => ({ ok: true, moves: moves.map(({ from, to }) => ({ from, to })) }));
  const a = (await readCollaborationDocument(made.store, "1-projects/a.md")).etag;
  const b = (await readCollaborationDocument(made.store, "1-projects/b.md")).etag;
  const moves = [
    { source: "1-projects/a.md", destination: "2-areas/a.md", expected_source_etag: a },
    { source: "1-projects/b.md", destination: "2-areas/b.md", expected_source_etag: b },
  ];

  await toolMoveNotes(made.store, "private", [], new Map(), moves, false);

  assert.deepEqual(made.batches[0].map((move) => move.expectedEtag), ["e1", "e2"]);
});

/*
 * One move or archive asked of the control plane (`/gateway/moves/start`). An archive took about 10 s in production,
 * and every one came back "could not start the move right now" from under the 8-second lookup timeout, though it had
 * moved (2026-11-03). It now waits longer, inside the tools' own limits.
 */
test("one move waits longer than a lookup, inside move_note's and archive_note's own limits", async () => {
  const timeouts = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => {
    timeouts.push(ms);
    return realSetTimeout(fn, 0, ...rest);
  };
  const hang = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });
  const env = { CONTROL_PLANE_URL: "https://control-plane.example.test", GATEWAY_SECRET: "s".repeat(32) };
  let error = null;
  try {
    await createControlPlane(env, { fetchImpl: hang }).startQueuedMove("cat_token", "ws_moves", "a.md", "4-archive/a.md");
  } catch (caught) {
    error = caught;
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.ok(timeouts.includes(CONTROL_PLANE_MOVE_TIMEOUT_MS));
  assert.ok(CONTROL_PLANE_MOVE_TIMEOUT_MS > CONTROL_PLANE_TIMEOUT_MS);
  assert.ok(CONTROL_PLANE_MOVE_TIMEOUT_MS < MOVE_TIMEOUTS.move_note && CONTROL_PLANE_MOVE_TIMEOUT_MS < MOVE_TIMEOUTS.archive_note);
  assert.ok(error instanceof ControlPlaneError && error.reason === "timed out");
});

/*
  A folder of 93 notes took 9.2 s in the control plane and the gateway gave up
  waiting, yet every note moved; the answer said "Nothing was changed" (production,
  2026-11-03). A timed-out folder move is told as maybe landed, and nothing is
  moved the old way on top of it.
*/
test("a keyed folder move the gateway gave up on is told as maybe landed, never as nothing changed", async () => {
  const timedOut = new ControlPlaneError("timed out", { reason: "timed out" });
  timedOut.reason = "timed out";
  const made = keyed({ "1-projects/a/x.md": { body: "x", etag: "e1" } }, () => { throw timedOut; });

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), "1-projects/a", "2-areas/a", false);

  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /may still finish; list 2-areas\/a\/ before sending it again/);
  assert.doesNotMatch(answer.content[0].text, /Nothing was changed/);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a folder move whose control plane timed out is not copied the old way on top", async () => {
  const timedOut = new ControlPlaneError("timed out", { reason: "timed out" });
  timedOut.reason = "timed out";
  const made = keyed({ "1-projects/a/x.md": { body: "x", etag: "e1" } }, () => { throw timedOut; }, { keyedLayout: false });

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), "1-projects/a", "2-areas/a", false);

  assert.match(answer.content[0].text, /may still finish/);
  assert.deepEqual(noteWrites(made.writes), []);
});

test("a folder move whose control plane is unreachable (not timed out) still says nothing changed", async () => {
  const made = keyed({ "1-projects/a/x.md": { body: "x", etag: "e1" } }, () => { throw new Error("offline"); });

  const answer = await toolMoveFolder(made.store, "private", [], new Map(), "1-projects/a", "2-areas/a", false);

  assert.match(answer.content[0].text, /Nothing was changed/);
});

/**
 * A batch in a workspace whose notes live in its object moves there, note by note, as `move_note` does: the
 * control plane's batch compares each version with its own row, which carries the bucket's etag, so a batch
 * versioned from the object's listing was refused as changed every time (@seyi's housekeeping, 2026-11-04 to
 * 2026-11-08). Sabotage: drop `objectBatchMove` from `startKeyedBatchMove` and the first case fails (the
 * control plane is asked).
 */
function inObject(files, answer) {
  const made = keyedBatch(files, (moves) => ({ ok: true, moves: moves.map(({ from, to }) => ({ from, to })) }));
  const sent = [];
  Object.defineProperty(made.store, "objectReading", {
    value: {
      client: { write: { move: async (body) => { sent.push(body); return answer(body, sent.length); } } },
      home: "object", behind: false, canWrite: true, scope: "private", names: new Set(), userId: "u1", workspaceId: "w1",
      log: () => {},
    },
    configurable: true,
  });
  return { ...made, sent };
}

test("a batch in an object-home workspace moves each note in the object, with its version, and never asks the control plane", async () => {
  const made = inObject(TWO_NOTES, (body) => ({ ok: true, files: [{ from: body.from, to: body.to }] }));

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);

  assert.notEqual(answer.isError, true, answer.content[0].text);
  assert.match(answer.content[0].text, /^moved notes: 2\n- 1-projects\/a\.md → 2-areas\/a\.md\n- 1-projects\/b\.md → 2-areas\/b\.md/);
  assert.deepEqual(made.sent.map((body) => [body.from, body.to, body.expectedEtag]), [
    ["1-projects/a.md", "2-areas/a.md", "e1"],
    ["1-projects/b.md", "2-areas/b.md", "e2"],
  ]);
  assert.deepEqual(made.batches, []);
});

test("a batch the object leaves to the control plane from the first note goes there whole, as before", async () => {
  const made = inObject(TWO_NOTES, () => ({ ok: false, code: "DEFER" }));

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);

  assert.match(answer.content[0].text, /moved notes: 2/);
  assert.equal(made.sent.length, 1);
  assert.equal(made.batches.length, 1);
});

test("a batch the object stops part-way names every move that landed and sends nothing to the control plane", async () => {
  const made = inObject(TWO_NOTES, (body, n) => (n === 1 ? { ok: true, files: [{ from: body.from, to: body.to }] } : { ok: false, code: "CHANGED" }));

  const answer = await toolMoveNotes(made.store, "private", [], new Map(), TWO_MOVES, false);

  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /^batch move partially applied: moved 1 of 2, then stopped at 1-projects\/b\.md: conflict/);
  assert.match(answer.content[0].text, /\n- 1-projects\/a\.md → 2-areas\/a\.md$/);
  assert.deepEqual(made.batches, []);
});

/**
 * A batch the object moved is recorded once, for every note in it, as the control plane's batch is: one audit entry
 * naming all its paths with its count. One record per note re-wrote `activity.md` and asked the search indexes once a
 * note, and a housekeeping run that moved dozens of notes died before its log was written (@seyi, 2026-11-09).
 * Sabotage: have `objectBatchMove` settle each note on its own and this sees one entry per note.
 */
test("a batch in an object-home workspace is recorded once, with every note it moved", async () => {
  const made = inObject(TWO_NOTES, (body) => ({ ok: true, files: [{ from: body.from, to: body.to }] }));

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
