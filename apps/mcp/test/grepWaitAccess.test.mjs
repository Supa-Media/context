// A search that waited for its turn is answered from the rows, rules and marks held once its turn came
// (`workspaceStore/grepHere.js` `settle`), through `ws.grep` and the gateway's `objectFirstGrep`.
//
// Sabotage record (temporary local edits, reverted, 2026-12-24):
//   the settle after the first line removed    → both "first line" tests fail.
//   `if (!waited)` made `if (true)`            → three "second line" tests fail.
//   the second listing replaced by the first   → "a moved note" fails.
//   either `clearance === null` answer removed after a wait → its line's "no longer a member" test fails.
//   the `queued.value === null` answer removed → "refused" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { ACCESS_HOMES } from "../src/workspaceStore/access.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { objectFirstGrep } from "../src/store/objectLookup.js";
import { GREP_BUSY, WIDE_GREPS, WIDE_GREP_WAIT_MS, limitWorkspaceGrep, takeWideGrepTurn } from "../src/workspaceStore/grepConcurrency.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const pause = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const rules = (visibility, version) => ({
  etag: `m.${version}`,
  accessVersion: version,
  folders: [
    { prefix: "deal", visibility },
    { prefix: "open", visibility: "team" },
    { prefix: "sealed", visibility: "private" },
  ],
  notes: [],
});
const row = (n, path, at = 10) => ({ id: `n${n}`, noteId: ID(n), path, kind: "file", uploaded: 1_762_000_000_000, at });

/** A workspace with `count` notes in `open` and one in `deal`, and a team reader's search of it. */
async function workspace(count) {
  const sql = durableSql();
  const store = { objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql), marks: workspaceMarks(sql) };
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(store, request) }) } };
  const ws = workspaceClient(env, "ws_one");
  await ws.rows.put([row(0, "deal/a.md"), ...Array.from({ length: count }, (_, i) => row(i + 1, `open/${String(i).padStart(4, "0")}.md`))]);
  await ws.rules.put(rules("team", 1));
  await ws.bodies.put(`notes/${ID(0)}.md`, "needle in the deal\n");
  for (let i = 1; i <= count; i += 1) await ws.bodies.put(`notes/${ID(i)}.md`, "needle\n");
  await ws.setHome(HOMES.OBJECT);
  store.members.put("members", [{ userId: "u1", personalWorkspaceId: "wp1", role: "member", groups: [], at: 1 }]);
  store.members.setHome(ACCESS_HOMES.OBJECT);
  const grep = objectFirstGrep({ client: ws, home: HOMES.OBJECT, scope: "team", names: [], workspaceId: "ws_one", userId: "u1", log: () => {} });
  return { store, ws, search: (fields = {}) => grep({ pattern: "needle", limit: 500, ...fields }) };
}

/** One folder's rule changed, and a note added there. */
async function changeRules(ws) {
  await ws.rules.put(rules("private", 2));
  await ws.rows.put([row(9000, "deal/new.md", 20)]);
  await ws.bodies.put(`notes/${ID(9000)}.md`, "needle too\n");
}
const inDeal = (answer) => answer.notes.filter((note) => note.path.startsWith("deal/")).map((note) => note.path);

/** Every place in the first line taken; answers how to free them. */
async function holdFirst(store) {
  const held = await Promise.all(Array.from({ length: WIDE_GREPS }, () => takeWideGrepTurn(store)));
  return () => held.forEach((turn) => turn.end());
}
/** The older queue's one place taken; answers how to free it. */
function holdSecond(store) {
  let free;
  const held = limitWorkspaceGrep(store, true, () => new Promise((resolve) => { free = resolve; }));
  return async () => {
    free("done");
    await held;
  };
}

test("first line: rules that changed are the ones it answers by", { skip }, async () => {
  const { store, ws, search } = await workspace(3);
  assert.deepEqual(inDeal(await search()), ["deal/a.md"]);
  const free = await holdFirst(store);
  const waiting = search();
  await pause();
  await changeRules(ws);
  free();
  const answer = await waiting;
  assert.deepEqual(inDeal(answer), []);
  assert.equal(answer.total, 3);
});

test("first line: a change still coming is not answered from here", { skip }, async () => {
  const { store, search } = await workspace(3);
  const free = await holdFirst(store);
  const waiting = search();
  await pause();
  store.marks.open("a-change-is-coming");
  free();
  assert.equal(await waiting, null);
});

test("first line: a reader no longer a member is not answered from here", { skip }, async () => {
  const { store, search } = await workspace(3);
  const free = await holdFirst(store);
  const waiting = search();
  await pause();
  store.members.remove("members", ["u1"], 2);
  free();
  assert.equal(await waiting, null);
});

/** Starts a search and answers once it is in the second line: a pause of a fixed length was too short on a busy machine. */
async function inLine(start) {
  const real = globalThis.setTimeout;
  let waiting;
  await new Promise((resolve, reject) => {
    globalThis.setTimeout = (run, ms, ...rest) => {
      // The one timer of this length is the limit on a wait, set as the wait begins.
      if (ms === WIDE_GREP_WAIT_MS) resolve();
      return real(run, ms, ...rest);
    };
    waiting = start();
    waiting.then(() => reject(new Error("it never waited")), reject);
  }).finally(() => { globalThis.setTimeout = real; });
  return { waiting };
}

test("second line: rules that changed are the ones it answers by", { skip }, async () => {
  for (const fields of [{}, { folder: "deal" }]) {
    const { store, ws, search } = await workspace(300);
    if (fields.folder) {
      await ws.rows.put(Array.from({ length: 300 }, (_, i) => row(i + 1, `deal/${String(i).padStart(4, "0")}.md`, 11)));
      assert.equal((await search(fields)).total, 301);
    }
    const free = holdSecond(store);
    const { waiting } = await inLine(() => search(fields));
    await changeRules(ws);
    await free();
    const answer = await waiting;
    assert.ok(answer.queueWaitMs > 0, "it did wait");
    assert.deepEqual(inDeal(answer), []);
    assert.equal(answer.total, fields.folder ? 0 : 300);
  }
});

test("second line: a moved note is taken where it is now", { skip }, async () => {
  const { store, ws, search } = await workspace(300);
  const free = holdSecond(store);
  const { waiting } = await inLine(() => search());
  await ws.rows.put([row(1, "sealed/0000.md", 20)]);
  await free();
  const paths = (await waiting).notes.map((note) => note.path);
  assert.ok(paths.includes("open/0001.md"));
  assert.ok(!paths.includes("open/0000.md") && !paths.includes("sealed/0000.md"));
});

test("second line: a change still coming is not answered from here", { skip }, async () => {
  const { store, search } = await workspace(300);
  const free = holdSecond(store);
  const { waiting } = await inLine(() => search());
  store.marks.open("a-change-is-coming");
  await free();
  assert.equal(await waiting, null);
});

test("second line: a reader no longer a member is not answered from here", { skip }, async () => {
  const { store, search } = await workspace(300);
  const free = holdSecond(store);
  const { waiting } = await inLine(() => search());
  store.members.remove("members", ["u1"], 2);
  await free();
  assert.equal(await waiting, null);
});

test("second line: a refused search says it is busy, and how long it waited", { skip }, async (t) => {
  const { store, search } = await workspace(300);
  const free = holdSecond(store);
  // Only the queue's own limit is brought forward.
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (run, ms, ...rest) => real(run, ms === WIDE_GREP_WAIT_MS ? 20 : ms, ...rest));
  const answer = await search();
  assert.equal(answer.error, GREP_BUSY);
  assert.ok(answer.queueWaitMs > 0);
  await free();
});
