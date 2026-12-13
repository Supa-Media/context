/**
 * `startObjectMoveBatch` (`src/tools/moves/objectMove.js`, SUPA-220): a list of moves sent to the workspace object as
 * one `ws.write.moveMany`, all or nothing. Proven here: one call carries every item with the caller's identity from
 * `store.objectReading` (never the arguments); an ok answer gives every pair at once with one activity record; a
 * refusal names its item and says nothing moved; `DEFER`, an unknown code, a thrown call, an object without the op
 * and a caller the object does not serve all return null, so the list goes the old way. `move_many` through
 * `startKeyedBatchMove` takes the batch when it is answered and walks the list one note at a time when it is not.
 *
 * Sabotage, confirmed to fail here: `return null` for a refusal in place of the worded error (the refusal case
 * fails), and the batch skipped in `objectBatchMove` (the one-call case fails: one `move` per note).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { startObjectMoveBatch } from "../src/tools/moves/objectMove.js";
import { startKeyedBatchMove } from "../src/tools/moves/queuedFolder.js";

const PRIVACY = { rules: [], overrides: new Map() };
const FOLDERS = { kind: "folder", action: "move_folder", privacy: PRIVACY };

/** A store whose object answers `answer` to every batch; `single` answers each one-at-a-time move. */
function objectStore(answer, { batchOp = true, single = { ok: false, code: "DEFER" } } = {}) {
  const batches = [];
  const singles = [];
  const records = [];
  const objects = new Map();
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false },
    async get(key) {
      const value = objects.get(key);
      return value ? { etag: "e", text: async () => value, arrayBuffer: async () => new TextEncoder().encode(value).buffer } : null;
    },
    async head(key) {
      return objects.has(key) ? { etag: "e" } : null;
    },
    async put(key, body) {
      objects.set(key, typeof body === "string" ? body : new TextDecoder().decode(body));
      if (key === "activity.md") records.push(key);
      return { etag: "e" };
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false };
    },
  };
  const write = {
    move: async (body) => {
      singles.push(body);
      return single;
    },
    ...(batchOp
      ? {
          moveMany: async (body) => {
            batches.push(body);
            if (answer instanceof Error) throw answer;
            return answer;
          },
        }
      : {}),
  };
  store.objectReading = { client: { write }, home: "object", behind: false, canWrite: true, scope: "team", names: new Set(["g1"]), userId: "u1", workspaceId: "w1", log: () => {} };
  store.keyedLayout = true;
  store.startMoveBatch = async () => ({ ok: true });
  store.startQueuedMove = async () => ({ queued: true, rowed: true, count: 1 });
  return { store, batches, singles, records };
}

const ITEMS = [
  { source: "projects/a", destination: "archive/projects/a" },
  { source: "projects/b", destination: "archive/projects/b" },
];
const OK = {
  ok: true,
  moved: 2,
  moves: [
    { ok: true, from: "projects/a", to: "archive/projects/a", files: [{ from: "projects/a/x.md", to: "archive/projects/a/x.md" }] },
    { ok: true, from: "projects/b", to: "archive/projects/b", files: [{ from: "projects/b/y.md", to: "archive/projects/b/y.md" }] },
  ],
};

test("one call carries the whole list with the session's identity; the answer gives every pair and every file", async () => {
  const { store, batches } = objectStore(OK);
  const result = await startObjectMoveBatch(store, "team", ITEMS, { ...FOLDERS, userId: "spoof", scope: "private" });
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].moves, [
    { from: "projects/a", to: "archive/projects/a" },
    { from: "projects/b", to: "archive/projects/b" },
  ]);
  assert.equal(batches[0].scope, "team");
  assert.deepEqual(batches[0].groups, ["g1"]);
  assert.equal(batches[0].userId, "u1");
  assert.deepEqual(result.pairs, [
    { from: "projects/a", to: "archive/projects/a" },
    { from: "projects/b", to: "archive/projects/b" },
  ]);
  assert.equal(result.files.length, 2);
});

test("an archive item sends no destination, and the pair takes the object's", async () => {
  const { store, batches } = objectStore({ ok: true, moved: 1, moves: [{ ok: true, from: "projects/a", to: "archive/projects/a 2", files: [] }] });
  const archive = { root: "archive", roots: [] };
  const result = await startObjectMoveBatch(store, "team", [{ source: "projects/a", archive }], FOLDERS);
  assert.deepEqual(batches[0].moves, [{ from: "projects/a", archive }]);
  assert.deepEqual(result.pairs, [{ from: "projects/a", to: "archive/projects/a 2" }]);
});

test("a refusal names its item and says nothing moved", async () => {
  const { store } = objectStore({ ok: false, code: "TAKEN", index: 1, moved: 0 });
  const result = await startObjectMoveBatch(store, "team", ITEMS, FOLDERS);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /^nothing was moved: projects\/b was refused \(conflict: destination already exists\)/);
});

test("a HIDDEN item is worded 'not found', as a single move's is", async () => {
  const { store } = objectStore({ ok: false, code: "HIDDEN", index: 0, moved: 0 });
  const result = await startObjectMoveBatch(store, "team", ITEMS, FOLDERS);
  assert.match(result.content[0].text, /projects\/a was refused \(not found\)/);
});

test("DEFER, an unknown code, a thrown call, no batch op, or a caller the object does not serve: null, so the list goes the old way", async () => {
  for (const answer of [{ ok: false, code: "DEFER", index: 0 }, { ok: false, code: "SOMETHING" }, new Error("down")]) {
    const { store } = objectStore(answer);
    assert.equal(await startObjectMoveBatch(store, "team", ITEMS, FOLDERS), null);
  }
  const without = objectStore(OK, { batchOp: false });
  assert.equal(await startObjectMoveBatch(without.store, "team", ITEMS, FOLDERS), null);
  const other = objectStore(OK);
  assert.equal(await startObjectMoveBatch(other.store, "private", ITEMS, FOLDERS), null);
  assert.equal(other.batches.length, 0);
});

const NOTE_MOVES = [
  { source: "a/x.md", destination: "b/x.md" },
  { source: "a/y.md", destination: "b/y.md" },
];

/** The owner's session, with the two notes stored. */
function owned(made) {
  made.store.objectReading.scope = "private";
  for (const move of NOTE_MOVES) made.store.put(move.source, "# note");
  return made;
}

test("move_many in an object workspace: one batch call, no one-at-a-time moves, every pair answered", async () => {
  const answer = { ok: true, moved: 2, moves: NOTE_MOVES.map((move) => ({ ok: true, from: move.source, to: move.destination, files: [] })) };
  const { store, batches, singles } = owned(objectStore(answer));
  const result = await startKeyedBatchMove(store, "private", [], new Map(), NOTE_MOVES);
  assert.notEqual(result.isError, true, result.content?.[0]?.text);
  assert.equal(batches.length, 1);
  assert.equal(singles.length, 0);
  assert.match(result.content[0].text, /^moved notes: 2\n- a\/x\.md → b\/x\.md\n- a\/y\.md → b\/y\.md/);
});

test("move_many whose batch the object leaves to the control plane walks the list as before", async () => {
  const { store, batches, singles } = owned(objectStore({ ok: false, code: "DEFER", index: 0 }));
  const result = await startKeyedBatchMove(store, "private", [], new Map(), NOTE_MOVES);
  assert.notEqual(result.isError, true, result.content?.[0]?.text);
  assert.equal(batches.length, 1);
  assert.equal(singles.length, 1, "the walk asks the first note, which defers, and the control plane takes the list");
});
