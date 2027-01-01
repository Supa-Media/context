/**
 * `src/workspaceStore/apartRows.js`: the record of rows held at two paths, and the narrowest reading of a path
 * (docs/decisions/storage-and-credentials/object-row-writes.md, "Keeping a push in step with the object"). Made-up ids.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { SEALED } from "../src/privacy/engine.js";
import { judgedAccessRows, renderedRules } from "../src/workspaceStore/accessRows.js";
import { settledRows } from "../src/workspaceStore/apartRows.js";
import { flushMirror } from "../src/workspaceStore/mirrorFlush.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { HELD, NORA, object, OPEN, WS } from "./pushedObject.mjs";

const NOW = 1_000_000;
/** A record from while the control plane kept a copy: it had the row `id` at `path`, this object at `here`. */
const onRecord = (o, id, path, here, stopped = 0) => o.store.sql.exec("INSERT INTO ws_apart (id, path, here, stopped, at) VALUES (?, ?, ?, ?, ?)", id, path, here, stopped, NOW);

test("a row on record is read by the control plane's folder over it, by the name sent and by its place since", () => {
  const shut = { ...judged("s", "folder", "x/new", "private"), sentAt: "x/s" };
  const top = judged("top", "folder", "x", "team");
  const n = (there) => [{ token: "n", kind: "file", live: "x/n.md", there, twin: "x/none/n.md" }];
  const at = (there, more = []) => bases(settledRows([top, shut], { apart: [...n(there), ...more] }))["x/n.md"];
  assert.equal(at("x/s/n.md"), "private");
  assert.equal(at("x/new/n.md"), "private");
  assert.equal(at("x/other/n.md"), undefined);
  // On record itself, it is where its record says.
  assert.equal(at("x/then/n.md", [{ token: "s", kind: "folder", live: "x/new", there: "x/then", twin: "x/else" }]), "private");
  // At one path on both sides, in another folder there.
  const same = [{ token: "n", kind: "file", live: "x/f/n.md", there: "x/f/n.md", twin: "x/f/n.md" }];
  assert.equal(bases(settledRows([top, judged("f", "folder", "x/f", "team"), { ...shut, sentAt: "x/f" }], { apart: same }))["x/f/n.md"], "private");
  for (const rows of [[shut, judged("f", "folder", "x/s", "team")], [judged("f", "folder", "x/s", "team"), shut]]) assert.equal(bases(settledRows([top, ...rows], { apart: n("x/s/n.md") }))["x/n.md"], "private");
  // Its folder there, by this object's name for the place, comes to be no wider than another at that path.
  const near = [top, judged("f", "folder", "x/s", "private"), judged("s", "folder", "x/s/t", "team"), judged("y", "folder", "y", "team"), judged("o", "file", "x/s/t/n.md", "team")];
  const far = [{ token: "n", kind: "file", live: "y/n.md", there: "x/n.md", twin: "x/s/t/n.md" }];
  assert.equal(bases(settledRows(near, { apart: far, shared: [{ kind: "folder", path: "x/s/t" }] }))["y/n.md"], "private");
  // A folder on record has what the control plane has in it, by the name sent, by a row here or by none.
  const o = [{ token: "o", kind: "folder", live: "x/new", there: "x/o", twin: "x/o" }];
  const inner = (path) => ({ ...judged("i", "folder", path, "private"), sentAt: "x/o/in" });
  for (const path of ["x/o/in", "y/in"]) assert.equal(bases(settledRows([top, judged("y", "folder", "y", "team"), inner(path)], { apart: o }))["x/new/in"], "private");
  // At one place on both sides there is nothing to carry.
  assert.equal(bases(settledRows([top, judged("y", "folder", "y", "team"), inner("y/in")], { apart: [{ ...o[0], live: "x/o" }] }))["x/o/in"], undefined);
  // And by where a record says it is since: the row is in one folder, on record at the same place as the other.
  const two = [{ token: "p", kind: "folder", live: "x/y", there: "x/z/o", twin: "x/z/o" }, { token: "o", kind: "folder", live: "x/z/new", there: "x/z/o", twin: "x/y" }];
  assert.equal(bases(settledRows([top, judged("z", "folder", "x/z", "team"), inner("x/y/in")], { apart: two }))["x/z/new/in"], "private");
  // One emptied here is where its record has it since, whatever name was sent.
  const gone = [{ token: "i", there: "x/o/in" }];
  assert.equal(bases(settledRows([top, { ...inner("x/w/in"), sentAt: "x/w/in" }], { apart: o, gone }))["x/new/in"], "private");
  assert.equal(bases(settledRows([top, { ...inner("x/w/in"), sentAt: "x/w/in" }], { apart: n("x/o/in/n.md"), gone }))["x/n.md"], "private");
  // The name sent comes with the row.
  const set = { rows: [{ token: "top", kind: "folder", path: "x", base: "team", grantees: [] }, { token: "s", kind: "folder", path: "x/s", base: "private", grantees: [] }], pending: [], accounts: false };
  assert.equal(bases(judgedAccessRows(set, (row) => (row.token === "s" ? "x/new" : row.path), NOW, { apart: n("x/s/n.md"), shared: [] }))["x/n.md"], "private");
});

const judged = (noteId, kind, path, base, grantees = []) => ({ noteId, kind, path, base, grantees });
const bases = (rows) => Object.fromEntries(rows.map((entry) => [entry.path, entry.base]));

test("a path is read by the narrowest of what stands there", () => {
  const top = judged("t", "folder", "x", "team");
  const list = [{ kind: "user", id: "u1", role: "view" }];
  for (const [a, b, base] of [["team", "team", "team"], ["team", "private", "private"], ["private", "team", "private"]]) {
    const [, one, more] = settledRows([top, judged("a", "file", "x/a.md", a), judged("b", "file", "x/a.md", b, list)]);
    assert.deepEqual([one.base, one.grantees, more], [base, [], undefined]);
  }
  const shut = judged("s", "folder", "x/s", "private");
  assert.deepEqual(bases(settledRows([top, shut, judged("a", "file", "x/s/a.md", "team")], { shared: [{ kind: "file", path: "x/s/a.md" }] })), { x: "team", "x/s": "private", "x/s/a.md": "private" });
  const apart = [{ token: "n", kind: "file", live: "x/n.md", there: "x/s/n.md", twin: "x/s/n.md" }];
  assert.deepEqual(bases(settledRows([top, shut], { apart })), { x: "team", "x/n.md": "private", "x/s": "private" });
  // Its own setting is the same in both places.
  assert.equal(bases(settledRows([top, shut, judged("n", "file", "x/n.md", "team")], { apart }))["x/n.md"], "team");
  // A folder's settings, its own and those under it, stand at its other place too.
  const moved = [{ token: "s", kind: "folder", live: "x/s", there: "x/o", twin: "y/o" }];
  const under = settledRows([top, judged("y", "folder", "y", "team"), judged("s", "folder", "x/s", "team"), judged("i", "folder", "x/s/in", "private")], { apart: moved });
  assert.deepEqual(bases(under), { x: "team", "x/s": "team", "x/s/in": "private", "x/o/in": "private", y: "team", "y/o/in": "private" });
  // A path read as the team's here is closed with its folder all the same.
  const listed = [top, judged("p", "folder", "x/p", "team", list), judged("g", "folder", "x/g", "private"), judged("o", "folder", "x/o", "team")];
  const inIt = [
    { token: "m", kind: "file", live: "x/p/m.md", there: "x/m.md", twin: "x/m.md" },
    { token: "o", kind: "folder", live: "x/o", there: "x/p/o", twin: "x/p/o" },
    { token: "g", kind: "folder", live: "x/g", there: "x/p", twin: "x/p" },
  ];
  assert.deepEqual(bases(settledRows(listed, { apart: inIt })), { x: "team", "x/g": "private", "x/o": "team", "x/p": "private", "x/p/m.md": "private", "x/p/o": "private" });
  // Another row's setting at the control plane's place is not its folder's.
  const other = [judged("y", "file", "x/s/n.md", "team"), top, shut];
  assert.equal(bases(settledRows(other, { apart }))["x/n.md"], "private");
  const plain = [top, shut];
  assert.equal(settledRows(plain), plain);
});

test("what a record alone closes is left out of what a change is decided by", async () => {
  const o = await object();
  const plain = o.store.access.memberRules(NOW);
  assert.equal(plain.lasting, plain.rules);
  o.store.rows.put([{ id: "row-s", path: "areas/s2", kind: "folder", at: 1 }]);
  await o.push(110, { rows: [OPEN, HELD, { token: "row-s", kind: "folder", path: "areas/s2", base: "private", grantees: [] }] });
  onRecord(o, "row-s", "areas/s1", "areas/s2");
  const { rules, lasting } = o.store.access.memberRules(NOW);
  const names = (each) => each.folders.filter((entry) => entry.visibility !== SEALED).map((entry) => `${entry.prefix}:${entry.visibility}`);
  assert.deepEqual(names(rules), ["areas:team", "areas/s1:private", "areas/s2:private"]);
  assert.deepEqual(names(lasting), ["areas:team", "areas/s2:private"]);

  // So a row that goes there, or is given that tier there, has it as a setting of its own; a new note is left to the control plane.
  const ids = [1, 2, 3, 4, 5].map((n) => `0190aaaa-0000-7000-8000-00000000010${n}`);
  const note = (noteId, path) => ({ id: `row-${noteId.slice(-1)}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag: "e", at: 1 });
  // The last keeps the folder there once the first has left it.
  o.store.rows.put([note(ids[4], "areas/s2/e.md"), note(ids[0], "areas/s2/a.md"), note(ids[1], "areas/s1/b.md"), note(ids[2], "areas/s1/c.md")]);
  await o.rename("areas/s2/a.md", "areas/s1/a.md", NOW + 1);
  const actor = { role: "owner", userId: "u1" };
  await o.write("ws.write.access", { path: "areas/s1/b.md", kind: "file", base: "private", tier: "private", actor }, NOW + 2);
  await o.write("ws.write.sharing", { path: "areas/s1/c.md", kind: "file", visibility: "private", actor }, NOW + 3);
  const own = new Map(o.store.access.set().rows.map((each) => [each.token, each.base]));
  assert.deepEqual(ids.slice(0, 3).map((id) => own.get(id)), ["private", "private", "private"]);
  const adopt = { workspaceId: WS, path: "areas/s1/d.md", noteId: ids[3], key: `notes/${ids[3]}.md`, etag: "e", size: 1, at: NOW + 4, tier: "private" };
  assert.equal((await (await serveWrites(o.store, "ws.write.adopt", adopt, NOW + 4)).json()).reason, "wider_here");
});

test("this object's own rules are read by where a folder emptied here is since", async () => {
  const o = await object();
  o.store.rows.put([{ id: "row-s", path: "areas/s", kind: "folder", at: 1 }]);
  o.store.rows.remove(["row-s"], 5);
  onRecord(o, "row-s", "areas/s", "areas/s");
  assert.deepEqual(o.store.access.standing([]).gone.map(({ token, there }) => [token, there]), [["row-s", "areas/s"]]);
});

test("a chat's folder stays sealed however many rows stand there", () => {
  const path = "tex/groups/one-two-three";
  const home = (token, id) => ({ token, kind: "folder", path, base: null, grantees: [{ kind: "user", id, role: "edit" }] });
  const set = { rows: [home("g1", "u1"), home("g2", "u2")], pending: [], accounts: false };
  for (const audience of ["member", "guest"]) {
    const { folders } = renderedRules(judgedAccessRows(set, () => null, 0, { apart: [], shared: [{ kind: "folder", path }] }), audience);
    assert.deepEqual(folders, [{ prefix: "tex/groups", visibility: SEALED }], audience);
  }
});

test("a folder this object made is one with what the control plane names there, unless it is on record elsewhere", async () => {
  const made = `o_${"a".repeat(32)}`;
  const theirs = { token: "row-theirs", kind: "folder", path: "areas/made", base: "team", grantees: [] };
  const shut = { ...OPEN, base: "private" };
  for (const live of [[], [{ id: "row-theirs", path: "areas/made", kind: "folder", at: 2 }]]) {
    const o = await object();
    o.store.rows.put([{ id: made, path: "areas/made", kind: "folder", at: 1 }]);
    await o.push(110, { rows: [shut, HELD, theirs], live });
    assert.equal(o.seen("areas/made/a.md"), "team");
    assert.equal(o.seen("areas/a.md"), "private");
  }
  const o = await object();
  o.store.rows.put([{ id: made, path: "areas/made", kind: "folder", at: 1 }]);
  onRecord(o, made, "open/first", "areas/made");
  o.store.rows.put([{ id: "row-open", path: "open", kind: "folder", at: 1 }]);
  await o.push(110, { rows: [shut, { ...OPEN, token: "row-open", path: "open" }, HELD, theirs] });
  const own = o.store.access.memberRules(NOW).rules.folders;
  assert.equal(own.find((rule) => rule.prefix === "areas/made")?.visibility, "private");
});

test("no answer to a move makes a record, one left from before is not lifted, and one that never counted still doesn't", async () => {
  for (const say of [(seq) => ({ applied: [seq] }), (seq) => ({ skipped: [{ seq, reason: "stopped" }] }), (seq) => ({ skipped: [{ seq, reason: "bad change" }] })]) {
    const o = await object();
    o.store.rows.put([{ id: "row-s", path: "areas/s2", kind: "folder", at: 1 }, { id: "row-t", path: "areas/t2", kind: "folder", at: 1 }]);
    onRecord(o, "row-s", "areas/s1", "areas/s2");
    onRecord(o, "row-t", "areas/t1", "areas/t2", 1);
    await o.rename("areas/plan.md", "areas/later.md", NOW + 1);
    let sent = 0;
    await flushMirror(o.store, async (_workspace, changes) => ((sent += 1), { applied: [], skipped: [], ...say(changes[0].seq) }), () => {});
    assert.deepEqual([sent, o.store.mirror.count(), o.store.access.apart.count()], [1, 0, 1]);
    assert.deepEqual(o.store.access.apart.held().map(({ token, there }) => [token, there]), [["row-s", "areas/s1"]]);
  }
});

test("a row on record stays closed by the folder it is in there, renamed here since, with its parent too", async () => {
  const OLD = { token: "row-old", kind: "folder", path: "areas/sub/old", base: "private", grantees: [] };
  const world = async () => {
    const o = await object({ ...HELD, base: "team" });
    o.store.rows.put([{ id: "row-sub", path: "areas/sub", kind: "folder", at: 1 }, { id: "row-old", path: "areas/sub/old", kind: "folder", at: 1 }]);
    const stays = "0190aaaa-0000-7000-8000-000000000201";
    o.store.rows.put([{ id: "row-stays", noteId: stays, path: "areas/sub/stays.md", kind: "file", storageKey: `notes/${stays}.md`, etag: "e", at: 1 }]);
    await o.push(110, { rows: [OPEN, OLD] });
    onRecord(o, "row-plan", "areas/sub/old/plan.md", "areas/plan.md");
    return o;
  };
  const shared = async (o, path, now) => {
    await o.write("ws.write.access", { path, kind: "folder", mode: "add", grantees: [{ kind: "user", id: "u2", role: "view" }], actor: NORA }, now);
    return o.seen("areas/plan.md");
  };
  for (const renames of [
    [["areas/sub/old", "areas/sub/older"]],
    [["areas/sub/old", "areas/sub/older"], ["areas/sub/older", "areas/last"]],
    [["areas/sub", "areas/under"]],
    [["areas/sub", "areas/under"], ["areas/under/old", "areas/last"]],
    [["areas/sub/old", "areas/last"], ["areas/sub", "areas/under"]],
  ]) {
    const o = await world();
    for (const [index, [from, to]] of renames.entries()) {
      await o.rename(from, to, NOW + index);
      assert.equal(o.seen("areas/plan.md"), "private", JSON.stringify(renames));
    }
    await flushMirror(o.store, async (_ws, changes) => ({ applied: [], skipped: changes.map(({ seq }) => ({ seq, reason: "stopped" })) }));
    const path = all(o, "SELECT path FROM ws_rows WHERE id = 'row-old'")[0].path;
    assert.equal(await shared(o, path, NOW + 50), "private", JSON.stringify(renames));
  }
  // With nothing on record, a rename writes nothing down.
  const o = await world();
  o.store.sql.exec("DELETE FROM ws_apart");
  await o.rename("areas/sub", "areas/under", NOW);
  assert.deepEqual(all(o, "SELECT id FROM ws_apart"), []);
});

const all = (o, query) => o.store.sql.exec(query).toArray();
