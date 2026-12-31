/**
 * `startObjectMoveBatch` (`src/tools/moves/objectMove.js`, SUPA-220): a list of moves sent to the workspace object as
 * one `ws.write.moveMany`, all or nothing. Proven here: one call carries every item with the caller's identity from
 * `store.objectReading` (never the arguments); an ok answer gives every pair at once with one activity record; a
 * refusal names its item and says nothing moved; a code it cannot word refuses the
 * whole list as one to try again; an object without the op or not serving the workspace returns null; a thrown call, which may have committed, answers
 * "could not confirm" and is never walked one at a time (t_o45j). `move_many` through
 * `startKeyedBatchMove` takes the batch's answer and never walks the list one note at a time.
 *
 * Sabotage, confirmed to fail here: `return null` for a refusal in place of the worded error (the refusal case
 * fails), and the batch skipped in `startKeyedBatchMove` (the one-call case fails: one `move` per note). Dec 14: `return null`
 * on a thrown call fails the three commit-then-throw cases; dropping the `landed` guard fails the archive-without-`to` case.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { startObjectMoveBatch } from "../src/tools/moves/objectMove.js";
import { startKeyedBatchMove } from "../src/tools/moves/keyedMoves.js";
import { toolMoveFolderBatch } from "../src/tools/moves/keyedFolder.js";

const PRIVACY = { rules: [], overrides: new Map() };
const FOLDERS = { kind: "folder", action: "move_folder", privacy: PRIVACY };

/** A store whose object answers `answer` to every batch; `single` answers each one-at-a-time move. */
function objectStore(answer, { batchOp = true, single = { ok: false, code: "NOT_READY" } } = {}) {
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

test("a list the object cannot decide just now is refused whole, as one to try again", async () => {
  for (const answer of [{ ok: false, code: "NOT_READY", index: 0 }, { ok: false, code: "SOMETHING" }]) {
    const { store } = objectStore(answer);
    const result = await startObjectMoveBatch(store, "team", ITEMS, FOLDERS);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /^unavailable: .*nothing was moved/);
  }
});

test("a workspace whose object has no batch op, or that its object does not serve: null, and nothing is asked", async () => {
  const without = objectStore(OK, { batchOp: false });
  assert.equal(await startObjectMoveBatch(without.store, "team", ITEMS, FOLDERS), null);
  const behind = objectStore(OK);
  behind.store.objectReading.behind = true;
  assert.equal(await startObjectMoveBatch(behind.store, "team", ITEMS, FOLDERS), null);
  assert.equal(behind.batches.length, 0);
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

test("move_many the object cannot decide just now is refused, and never walked one at a time", async () => {
  const { store, batches, singles } = owned(objectStore({ ok: false, code: "NOT_READY", index: 0 }));
  const result = await startKeyedBatchMove(store, "private", [], new Map(), NOTE_MOVES);
  assert.equal(result.isError, true);
  assert.equal(batches.length, 1);
  assert.equal(singles.length, 0);
});

// Bug Basher's QA (t_o45j), gap 2: a batch call that throws after the object committed. Replayed with an object whose
// moveMany moves everything and then loses its answer.
/** `objectStore` whose batch commits (the sources are gone, the destinations hold them) and then throws. */
function committedThenThrows() {
  const made = objectStore(new Error("connection reset"));
  const { write } = made.store.objectReading.client;
  const commit = write.moveMany;
  write.moveMany = async (body) => {
    for (const move of body.moves) {
      for (const key of [...(await made.store.list({ prefix: move.from })).objects].map((object) => object.key)) {
        await made.store.put(move.to + key.slice(move.from.length), "# note");
        await made.store.delete(key);
      }
    }
    return commit(body);
  };
  // After the commit a one-at-a-time move finds no source, which is what made the old walk answer "not found".
  made.store.objectReading.client.write.move = async (body) => {
    made.singles.push(body);
    return { ok: false, code: "NOT_FOUND" };
  };
  return made;
}

test("a folder batch that commits and then throws is answered 'could not confirm', and nothing is tried one at a time", async () => {
  const made = committedThenThrows();
  for (const item of ITEMS) await made.store.put(`${item.source}/x.md`, "# note");
  const result = await startObjectMoveBatch(made.store, "team", ITEMS, FOLDERS);
  assert.equal(result?.isError, true, "a thrown call is never null, which would send the list one at a time");
  assert.match(result.content[0].text, /^could not confirm the move: .*re-read the sources before retrying$/);
  assert.equal(made.batches.length, 1);
  assert.equal(made.singles.length, 0);
  assert.equal(await made.store.head("archive/projects/a/x.md") !== null, true, "the commit stands");
});

test("the folder batch tool says a thrown call is unconfirmed, never 'not batched', so moveItems does not fan out", async () => {
  const made = committedThenThrows();
  const result = await toolMoveFolderBatch(made.store, "team", [], new Map(), ITEMS);
  assert.equal(result.isError, true);
  assert.notEqual(result.batched, false);
  assert.equal(made.singles.length, 0);
});

test("move_many whose note batch commits and then throws walks no note one at a time", async () => {
  const made = owned(committedThenThrows());
  const result = await startKeyedBatchMove(made.store, "private", [], new Map(), NOTE_MOVES);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /^could not confirm the move/);
  assert.equal(made.singles.length, 0);
});

// Bug Basher's minor: an archive item the object answers with no `to` gets no forwarding row to `undefined`.
test("an archive item the object leaves without a destination is named, and no pair goes to undefined", async () => {
  const { store } = objectStore({
    ok: true,
    moved: 2,
    moves: [{ ok: true, from: "projects/a", files: [] }, { ok: true, from: "projects/b", to: "archive/projects/b", files: [] }],
  });
  const archive = { root: "archive", roots: [] };
  const result = await startObjectMoveBatch(store, "team", [{ source: "projects/a", archive }, { source: "projects/b", archive }], FOLDERS);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /did not say where projects\/a landed/);
  assert.match(result.content[0].text, /- projects\/b → archive\/projects\/b/);
  assert.doesNotMatch(result.content[0].text, /undefined/);
});
