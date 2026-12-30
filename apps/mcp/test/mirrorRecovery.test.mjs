import assert from "node:assert/strict";
import { test } from "node:test";
import { mirrorInventory } from "../src/workspaceStore/mirrorRecovery.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { object, WS, OPEN, HELD } from "./pushedObject.mjs";

const zero = { missing: 0, changed: 0, extra: 0 };
const alice = { kind: "user", id: "u2", role: "edit", grantedBy: "u1", grantedAt: 1000 };
const bob = { ...alice, id: "u3" };
const note = { ...HELD, grantees: [alice, bob] };

async function world() {
  const o = await object(note);
  o.store.access.put({ ...o.store.access.set(), granters: true, dated: true });
  o.store.marks = workspaceMarks(o.store.sql);
  const copy = { rows: o.store.rows.list().rows, access: o.store.access.set() };
  const ask = async () => (await serveWorkspaceStore(o.store, new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.rows.mirrorInventory" })) },
    body: JSON.stringify({ workspaceId: WS, copy }),
  }))).json();
  return { ...o, copy, ask };
}

test("one stable snapshot reports missing rows, moves, pending bases and stale grants without writing", async () => {
  const { store, copy, ask } = await world();
  const initial = await ask();
  assert.equal(initial.served, true);
  for (const part of ["rows", "settings", "grants", "pending"]) assert.deepEqual(initial[part], zero);
  store.rows.put([{ ...copy.rows.find(r => r.kind === "file"), path: "areas/new.md", at: 10 },
    { id: "fresh", kind: "file", path: "areas/fresh.md", at: 10 }]);
  store.access.put({ ...copy.access, version: copy.access.version + 1,
    rows: [OPEN, { ...note, base: "team", grantees: [{ ...alice, role: "view", grantedAt: 1001 }] }],
    pending: [{ path: "future.md", base: "private", kind: "file", at: 100 }] });
  const answer = await ask();
  assert.deepEqual(answer.rows, { missing: 1, changed: 1, extra: 0 });
  assert.deepEqual(answer.grants, { missing: 0, changed: 1, extra: 1 });
  assert.equal(answer.settings.changed, 1);
  assert.equal(answer.pending.missing, 1);
  assert.deepEqual(await ask(), answer);
  assert.doesNotMatch(JSON.stringify(answer), /areas|\.md|u2|u3/);
  assert.equal(store.access.set().rows.flatMap(row => row.grantees).length, 1);
});

test("a stopped write leaves a watermark and an erased row is counted, never recreated", async () => {
  const { store, ask } = await world();
  store.rows.remove(["row-plan"], 100);
  const seq = store.mirror.enqueue(WS, { op: "wrote", record: {}, objectAt: 100 }, 100);
  assert.deepEqual(await ask(), { served: false });
  store.mirror.answered(store.mirror.pending(), [], [{ seq, reason: "stopped" }]);
  const result = await ask();
  assert.equal(result.seq, seq);
  assert.equal(result.rows.extra, 1);
  assert.equal(result.tombstones, 1);
  assert.equal(store.rows.list().rows.length, 1);
});

test("incomplete or unsettled inventories are never served", async () => {
  const { store, copy } = await world();
  const refused = { served: false };
  assert.deepEqual(mirrorInventory(store, { ...copy, rows: [...copy.rows, ...copy.rows] }), refused);
  assert.deepEqual(mirrorInventory(store, { ...copy, access: { ...copy.access, moving: 1 } }), refused);
  assert.deepEqual(mirrorInventory(store, { ...copy, rows: Array(501).fill(copy.rows[0]) }), refused);
  assert.deepEqual(mirrorInventory({ ...store, marks: { behind: () => true } }, copy), refused);
  store.rows.setHome("dual");
  assert.deepEqual(mirrorInventory(store, copy), refused);
});

test("a grant with only its giver or date changed is a difference, and held removals survive inventory", async () => {
  const { store, copy, ask, write } = await world();
  const grants = copy.access.rows.find(row => row.kind === "file").grantees;
  grants[0].grantedAt++;
  grants[1].grantedBy = "u9";
  assert.equal((await ask()).grants.changed, 2);
  await write("ws.write.access", { path: HELD.path, actor: { role: "owner", userId: "u1" }, grantees: [] }, Date.now());
  const queue = store.mirror.pending();
  store.mirror.answered(queue, [], queue.map(({ seq }) => ({ seq, reason: "stopped" })));
  const report = await ask();
  assert.ok(report.refused > 0);
  assert.equal(report.grants.extra, 2);
  assert.deepEqual(await ask(), report);
});

test("sealed chat maps compare by name and value, never insertion order, and require both maps", async () => {
  const { store, copy, ask } = await world();
  const first = "a".repeat(64);
  const second = "b".repeat(64);
  const homes = { "kite-willow-rocket": first, "star-leaf-tree": second };
  store.access.put({ ...copy.access, sealsChats: true, chatHomes: homes });
  copy.access.sealsChats = true;
  assert.deepEqual(await ask(), { served: false });
  copy.access.chatHomes = { "star-leaf-tree": second, "kite-willow-rocket": first };
  assert.equal((await ask()).policyChanged, false);
  copy.access.chatHomes["star-leaf-tree"] = first;
  const changed = await ask();
  assert.equal(changed.policyChanged, true);
  assert.doesNotMatch(JSON.stringify(changed), /star-leaf-tree|kite-willow-rocket|a{64}|b{64}/);
  store.access.put({ ...copy.access, chatHomes: undefined });
  assert.deepEqual(await ask(), { served: false });
});

test("missing access provenance and oversized tombstone or overlay sets are refused", async () => {
  const { store, copy, ask } = await world();
  for (const key of ["granters", "dated"]) {
    copy.access[key] = false;
    assert.deepEqual(await ask(), { served: false });
    copy.access[key] = true;
  }
  for (let i = 0; i <= 500; i++) {
    store.sql.exec("INSERT INTO ws_apart(id,path,here,stopped,at) VALUES (?,?,?,1,1)", String(i), "a", "b");
  }
  assert.deepEqual(await ask(), { served: false });
  store.sql.exec("DELETE FROM ws_apart");
  for (let i = 0; i <= 500; i++) {
    store.sql.exec("INSERT INTO ws_rows(id,path,kind,at,gone) VALUES (?,?,'file',1,1)", String(i), "gone");
  }
  assert.deepEqual(await ask(), { served: false });
});

test("diagnostic refusals disclose only a fixed category and never compare partial snapshots", async () => {
  const { store, copy } = await world();
  const data = { ...copy, explain: true };
  const check = (overrides, reason) => assert.deepEqual(mirrorInventory({ ...store, ...overrides }, data), { served: false, reason });
  check({ marks: { behind: () => true } }, "behind");
  check({ mirror: { pending: () => [{}] } }, "outbox");
  check({ access: { set: () => null } }, "noAccessSet");
  check({ access: { set: () => { throw new Error("private data"); } } }, "invalidSnapshot");
  check({ access: { set: () => ({}), chatHomes: () => ({}) } }, "objectHeader");
  data.access = { ...copy.access, dated: false };
  check({}, "copyAccess");
});

test("missing grant provenance is diagnosed without accepting a partial set or leaking identifiers", async () => {
  const { store, copy } = await world();
  const raw = store.access.set();
  const check = (changes, reason, empty = false) => {
    const base = empty ? { ...raw, rows: [] } : raw;
    const access = { set: () => ({ ...base, ...changes }), chatHomes: () => null };
    const data = { ...copy, access: base };
    assert.deepEqual(mirrorInventory({ ...store, access }, data), { served: false });
    assert.deepEqual(mirrorInventory({ ...store, access }, { ...data, explain: true }), { served: false, reason });
  };
  check({ moving: 1 }, "objectMoving");
  check({ sealsChats: true }, "objectChatHomes");
  for (const [changes, reason] of [[{ granters: false }, "grantors"], [{ dated: false }, "dates"], [{ granters: false, dated: false }, "both"]]) {
    check(changes, reason + "WithGrants");
    check(changes, reason + "Empty", true);
  }
});

test("an invalid copy is never counted as an empty grant set", async () => {
  const { store, copy } = await world();
  const access = { set: () => ({ ...store.access.set(), dated: false }), chatHomes: () => null };
  const result = mirrorInventory({ ...store, access }, { ...copy, explain: true, access: { ...copy.access, rows: [null] } });
  assert.deepEqual(result, { served: false, reason: "copyAccess" });
});

test("empty grant metadata permits only opted-in structural counts, never verification", async () => {
  const { store, copy, ask } = await world();
  copy.access.rows = [OPEN, HELD];
  copy.structure = true;
  const empty = { rows: zero, settings: zero, grants: zero, pending: zero,
    tombstones: 0, refused: 0, moves: 0, leftOut: 0, policyChanged: false };
  for (const [flags, reason] of [[{ granters: false }, "grantorsEmpty"], [{ dated: false }, "datesEmpty"],
    [{ granters: false, dated: false }, "bothEmpty"]]) {
    store.access.put({ ...copy.access, ...flags });
    copy.explain = false;
    assert.deepEqual(await ask(), { served: false });
    copy.explain = true;
    assert.deepEqual(await ask(), { served: false, reason, structure: empty });
  }
  copy.access = store.access.set();
  store.rows.remove(["row-plan"], 100);
  store.access.put({ ...copy.access, accounts: true, rows: [OPEN, { ...HELD, base: "team" }],
    pending: [{ path: "future.md", kind: "file", base: "private", at: 10 }] });
  store.access.setLeftOut([{ token: HELD.token, id: "private-user" }]);
  const before = store.access.set();
  const expected = { served: false, reason: "bothEmpty", structure: {
    ...empty, rows: { ...zero, extra: 1 }, settings: { ...zero, changed: 1 }, pending: { ...zero, missing: 1 },
    tombstones: 1, leftOut: 1, policyChanged: true,
  } };
  assert.deepEqual(await ask(), expected);
  assert.deepEqual(await ask(), expected);
  assert.deepEqual(store.access.set(), before);
  assert.deepEqual(store.access.leftOut(), [{ token: HELD.token, id: "private-user" }]);
});

test("structural counts require two complete, settled snapshots with no grants on either side", async () => {
  const { store, copy } = await world();
  const access = { ...copy.access, rows: [HELD], dated: false };
  const data = { ...copy, access, explain: true, structure: true };
  const check = (overrides, reason) => assert.deepEqual(mirrorInventory(store, { ...data, ...overrides }), { served: false, reason });
  store.access.put({ ...access, rows: [note] });
  check({}, "datesWithGrants");
  store.access.put(access);
  check({ access: copy.access }, "datesWithGrants");
  for (const extra of [{ moving: 1 }, { accounts: undefined }, { sealsChats: true }, { pending: undefined },
    { version: -1 }, { dated: "false" }, { rows: [null] }]) check({ access: { ...access, ...extra } }, "copyAccess");
  check({ rows: [...copy.rows, ...copy.rows] }, "invalidSnapshot");
  check({ rows: Array(501).fill(copy.rows[0]) }, "sizeLimit");
  store.mirror.enqueue(WS, { op: "wrote", record: {}, objectAt: 1 }, 1);
  check({}, "outbox");
});
