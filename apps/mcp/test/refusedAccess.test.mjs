import { test } from "node:test";
import assert from "node:assert/strict";

import { flushMirror } from "../src/workspaceStore/mirrorFlush.js";
import { world } from "./moveLinks.helpers.mjs";
import { HELD, NEW, NORA, NOTE, object, OPEN } from "./pushedObject.mjs";

const PLAN = "areas/plan.md";
const TEAM = { ...HELD, base: "team" };
const DAY = 24 * 60 * 60 * 1000;
const U2 = { kind: "user", id: "u2", role: "view" };
const U3 = { kind: "user", id: "u3", role: "view" };
const differs = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
const twice = (access) => ({ ...access, rows: [...access.rows, access.rows[0]] });

/** Everything queued is answered `stopped`: by the object itself, or by the control plane for what it keeps a record of. */
const refuse = (o) =>
  flushMirror(o.store, async (_workspace, changes) => ({ applied: [], skipped: changes.map((change) => ({ seq: change.seq, reason: "stopped" })) }), () => {});
/** Everything queued is answered by `say(change)`: `null` for applied, else the reason it was skipped. No flush: a change the control plane keeps no record for is never sent. */
const answer = (o, say) => {
  const items = o.store.mirror.pending();
  const said = items.map((item) => ({ seq: item.seq, reason: say(item.change) }));
  o.store.mirror.answered(items, said.filter((entry) => entry.reason === null).map((entry) => entry.seq), said.filter((entry) => entry.reason !== null));
};
const setAccess = (o, path, fields, now = Date.now()) => o.write("ws.write.access", { path, actor: NORA, ...fields }, now);
const listOf = (o, token = NOTE) => o.store.access.set().rows.find((row) => row.token === token)?.grantees.map((grantee) => grantee.id) ?? [];
const kept = (o) => o.store.sql.exec("SELECT place, part FROM ws_refused_access").toArray().length;
const asked = (o) => o.store.mirror.pending().filter((item) => item.change.op === "narrowBases" && item.change.record.rows.length === 0).length;
const isPrivate = (o, path, why) => {
  for (const audience of ["member", "guest"]) assert.equal(o.seen(path, audience), "private", `${why ?? path} (${audience})`);
};
const noteRow = (path) => ({ id: "row-x", noteId: NEW, path, kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 });

for (const [how, sent] of [["whole", {}], ["with rules rendered differently", { edit: differs }]]) {
  test(`a base is kept, sets ${how}`, async () => {
    const o = await object(TEAM);
    assert.equal(o.seen(PLAN), "team");
    const now = Date.now();
    await setAccess(o, PLAN, { base: "private" }, now);
    await refuse(o);
    for (const later of [5000, DAY, 30 * DAY]) {
      const answer = await o.push(now + later, { ...sent, at: now + later });
      assert.equal(answer.access.kept, true);
      isPrivate(o, PLAN, `set read ${later} ms later`);
      assert.equal(o.seen("areas/new.md"), "team", "the rest is as sent");
    }
    assert.equal(asked(o), 0, "no fresh push is asked for");
  });
}

test("a base is kept, rules without their set", async () => {
  for (const sent of [{ alone: true }, { set: twice }]) {
    const o = await object(TEAM);
    const now = Date.now();
    await setAccess(o, PLAN, { base: "private" }, now);
    await refuse(o);
    await o.push(now + DAY, { ...sent, at: now + DAY });
    isPrivate(o, PLAN);
    await o.push(now + DAY + 1, { at: now + DAY + 1 });
    isPrivate(o, PLAN, "its set after");
  }
});

test("a base is kept, other changes taken after it", async () => {
  const o = await object(TEAM);
  const now = Date.now();
  await setAccess(o, PLAN, { base: "private" }, now);
  await refuse(o);
  // Taken: a change to another note, and one to this note that says nothing of its base.
  await setAccess(o, "areas/later.md", { base: "private" }, now + 1);
  await setAccess(o, PLAN, { grantees: [U2] }, now + 2);
  await o.taken();
  const rows = [OPEN, { ...TEAM, grantees: [U2] }];
  for (const later of [5000, DAY]) {
    await o.push(now + later, { rows, at: now + later });
    assert.notEqual(o.seen(PLAN), "team");
    assert.equal(o.seen(PLAN, "guest"), o.seen(PLAN), "the person named, and nobody else");
    assert.equal(o.store.access.set().rows.find((row) => row.token === NOTE).base, "private");
  }
});

test("a base taken after one kept takes its place", async () => {
  const o = await object(TEAM);
  const now = Date.now();
  await setAccess(o, PLAN, { base: "private" }, now);
  await refuse(o);
  await setAccess(o, PLAN, { base: "team" }, now + 1);
  answer(o, () => null);
  assert.equal(kept(o), 0);
  await o.push(now + DAY, { at: now + DAY });
  assert.equal(o.seen(PLAN), "team");
});

test("one word is kept for a base, the last", async () => {
  for (const last of ["private", "team"]) {
    const o = await object(TEAM);
    const now = Date.now();
    const words = last === "private" ? ["private", "team", "private"] : ["private", "team", "private", "team"];
    for (const [n, base] of words.entries()) {
      await setAccess(o, PLAN, { base }, now + n);
      await refuse(o);
    }
    assert.equal(kept(o), 1);
    await o.push(now + DAY, { at: now + DAY });
    assert.equal(o.seen(PLAN), last);
  }
});

test("two answers in one batch, in order", async () => {
  const o = await object(TEAM);
  const now = Date.now();
  await setAccess(o, PLAN, { base: "private" }, now);
  await setAccess(o, PLAN, { base: "team" }, now + 1);
  await flushMirror(o.store, async (_workspace, [first, second]) => ({ applied: [second.seq], skipped: [{ seq: first.seq, reason: "stopped" }] }), () => {});
  await o.push(now + DAY, { at: now + DAY });
  assert.equal(o.seen(PLAN), "team");
});

test("a base given by a move is kept", async () => {
  const o = await object();
  const now = Date.now();
  o.store.rows.put([{ id: "row-own", path: "own", kind: "folder", at: 1 }, noteRow("own/x.md")]);
  await o.rename("own/x.md", "areas/x.md", now);
  await refuse(o);
  for (const later of [5000, DAY]) {
    await o.push(now + later, { at: now + later });
    isPrivate(o, "areas/x.md");
  }
});

for (const [how, settle] of [
  ["its wait and its row both refused", async (o) => await refuse(o)],
  ["its wait refused and its row taken", async (o, wait) => { if (wait) await refuse(o); else await o.taken(); }],
  ["its wait taken and its row refused", async (o, wait) => { if (wait) await o.taken(); else await refuse(o); }],
]) {
  test(`a new note's base is kept: ${how}`, async () => {
    const o = await object();
    const now = Date.now();
    await setAccess(o, "areas/new.md", { base: "private" }, now);
    await settle(o, true);
    if (how.startsWith("its wait refused") || how.startsWith("its wait and")) {
      await o.push(now + 3000, { at: now + 3000 });
      isPrivate(o, "areas/new.md", "waiting");
    }
    await o.write("ws.write.adopt", { path: "areas/new.md", noteId: NEW, key: `notes/${NEW}.md`, etag: "e3", at: now, tier: "private" }, now + 4000);
    await settle(o, false);
    await o.push(now + DAY, { at: now + DAY });
    isPrivate(o, "areas/new.md");
    await o.rename("areas/new.md", "areas/newer.md", now + DAY + 1);
    await o.taken();
    await o.push(now + 2 * DAY, { at: now + 2 * DAY });
    isPrivate(o, "areas/newer.md", "renamed");
  });
}

test("a waiting base is over with its hour", async () => {
  const o = await object();
  const now = Date.now();
  await setAccess(o, "areas/new.md", { base: "private" }, now - 2 * 60 * 60 * 1000);
  await refuse(o);
  await o.push(now + DAY, { at: now + DAY });
  assert.equal(o.seen("areas/new.md"), "team");
  assert.equal(kept(o), 0);
});

test("a waiting base past its hour is not a new note's", async () => {
  const o = await object();
  const now = Date.now();
  await setAccess(o, "areas/new.md", { base: "private" }, now - 2 * 60 * 60 * 1000);
  await refuse(o);
  await o.write("ws.write.adopt", { path: "areas/new.md", noteId: NEW, key: `notes/${NEW}.md`, etag: "e3", at: now, tier: "team" }, now);
  await refuse(o);
  await o.push(now + DAY, { at: now + DAY });
  assert.equal(o.seen("areas/new.md"), "team");
});

test("list changes are kept, on one row and on all", async () => {
  const o = await object({ ...HELD, grantees: [U2, U3] });
  const now = Date.now();
  await setAccess(o, PLAN, { grantees: [U3] }, now);
  await refuse(o);
  await o.push(now + DAY, { at: now + DAY });
  assert.deepEqual(listOf(o), ["u3"]);
  await o.write("ws.write.dropGrantee", { kind: "user", id: "u3", actor: NORA }, now + DAY + 1);
  await refuse(o);
  const rows = [{ ...OPEN, grantees: [U3] }, { ...HELD, grantees: [U2, U3] }];
  await o.push(now + 2 * DAY, { rows, at: now + 2 * DAY });
  assert.deepEqual([listOf(o), listOf(o, "row-areas")], [[], []]);
});

for (const landed of [true, false]) {
  test(`a list change on one row after one on all (${landed ? "taken" : "kept"})`, async () => {
    const o = await object({ ...HELD, grantees: [U2] });
    const now = Date.now();
    await o.write("ws.write.dropGrantee", { kind: "user", id: "u2", actor: NORA }, now);
    await refuse(o);
    await setAccess(o, PLAN, { grantees: [U2] }, now + 1);
    if (landed) await o.taken();
    else await refuse(o);
    const rows = [{ ...OPEN, grantees: [U2] }, { ...HELD, grantees: [U2] }];
    for (const later of [DAY, 2 * DAY]) {
      await o.push(now + later, { rows, at: now + later });
      assert.deepEqual([listOf(o), listOf(o, "row-areas")], [["u2"], []]);
    }
    await o.push(now + 3 * DAY, { rows: [OPEN, { ...HELD, grantees: [U2] }], at: now + 3 * DAY });
    await o.push(now + 4 * DAY, { rows, at: now + 4 * DAY });
    assert.equal(kept(o), 0);
    assert.deepEqual(listOf(o, "row-areas"), ["u2"]);
  });
}

test("a word is over once a later set says the same", async () => {
  const o = await object(TEAM);
  const now = Date.now();
  await setAccess(o, PLAN, { base: "private" }, now);
  await refuse(o);
  await o.push(now + 1000, { rows: [OPEN, HELD], at: now - 50 });
  assert.equal(kept(o), 1, "read before the refusal");
  await o.push(now + DAY, { rows: [OPEN, HELD], at: now + DAY });
  assert.equal(kept(o), 0);
  await o.push(now + 2 * DAY, { at: now + 2 * DAY });
  assert.equal(o.seen(PLAN), "team");
});

test("a word never widens a set", async () => {
  const o = await object();
  const now = Date.now();
  await setAccess(o, PLAN, { base: "team", grantees: [U2] }, now);
  await refuse(o);
  await o.push(now + DAY, { at: now + DAY });
  isPrivate(o, PLAN);
  assert.deepEqual(listOf(o), []);
});

test("other answers keep nothing", async () => {
  const o = await object(TEAM);
  const now = Date.now();
  await setAccess(o, PLAN, { base: "private" }, now);
  answer(o, () => "changed");
  assert.equal(kept(o), 0);
});

test("a person added, kept, then taken off again is told of as taken off", async () => {
  const o = await object(HELD);
  const now = Date.now();
  await setAccess(o, PLAN, { grantees: [U2] }, now);
  await refuse(o);
  await o.push(now + DAY, { at: now + DAY });
  assert.deepEqual([...o.store.mirror.lastList(NOTE, "file").values()].map((grantee) => grantee.id), ["u2"]);
  await setAccess(o, PLAN, { grantees: [] }, now + DAY + 1);
  const [queued] = o.store.mirror.pending();
  assert.deepEqual(queued.change.record.removed.map((grantee) => grantee.id), ["u2"]);
  answer(o, () => null);
  assert.equal(kept(o), 0);
  assert.equal(o.store.mirror.lastPut("user", "u2"), false);
});

test("a kept grant stays until a set names the same giver and time", async () => {
  const held = { ...HELD, grantees: [{ ...U2, grantedBy: "u1", grantedAt: 5 }] };
  const full = (access) => ({ ...access, granters: true, dated: true });
  const o = await object(held);
  const now = Date.now();
  const owner = { role: "owner", userId: "u9" };
  await o.write("ws.write.access", { path: PLAN, actor: owner, grantees: [] }, now);
  await o.write("ws.write.access", { path: PLAN, actor: owner, grantees: [U2] }, now + 1);
  await refuse(o);
  await o.push(now + DAY, { rows: [OPEN, held], at: now + DAY, set: full });
  assert.equal(kept(o), 1);
  assert.equal(o.store.access.set().rows.find((row) => row.token === NOTE).grantees[0].grantedBy, "u9");
  const same = { ...HELD, grantees: [{ ...U2, grantedBy: "u9", grantedAt: now + 1 }] };
  await o.push(now + 2 * DAY, { rows: [OPEN, same], at: now + 2 * DAY, set: full });
  assert.equal(kept(o), 0);
});

test("a base kept for a note since erased does not close its name", async () => {
  const o = await object(TEAM);
  const now = Date.now();
  await setAccess(o, PLAN, { base: "private" }, now);
  await refuse(o);
  o.store.rows.remove(["row-plan"], now + 1);
  o.store.rows.put([noteRow(PLAN)]);
  await o.push(now + DAY, { rows: [OPEN], at: now + DAY });
  assert.equal(o.seen(PLAN), "team");
});

test("a waiting base does not lapse while its note is still to be answered for", async () => {
  const o = await object();
  const now = Date.now();
  const born = now - 2 * 60 * 60 * 1000;
  await setAccess(o, "areas/new.md", { base: "private" }, born);
  await refuse(o);
  await o.write("ws.write.adopt", { path: "areas/new.md", noteId: NEW, key: `notes/${NEW}.md`, etag: "e3", at: born, tier: "private" }, born + 1);
  await o.push(now, { at: now });
  await refuse(o);
  await o.push(now + DAY, { at: now + DAY });
  isPrivate(o, "areas/new.md");
});

test("an erased note's old entry does not open its name", async () => {
  const closed = { ...OPEN, base: "private" };
  const open = { ...HELD, base: "team" };
  const o = await object(open);
  const now = Date.now();
  await setAccess(o, PLAN, { base: "private" }, now);
  await refuse(o);
  o.store.rows.remove(["row-plan"], now + 1);
  await o.push(now + DAY, { rows: [closed, open], at: now + DAY });
  isPrivate(o, PLAN);
});

for (const erasedFromTrash of [true, false]) {
  test(`a folder's kept base, its row ${erasedFromTrash ? "erased from the trash" : "left empty by a move"}`, async () => {
    const o = await object();
    const now = Date.now();
    const own = { token: "row-own", kind: "folder", path: "own", base: "team", grantees: [] };
    o.store.rows.put([{ id: "row-own", path: "areas/own", kind: "folder", at: 1 }]);
    await o.push(now, { rows: [OPEN, own], at: now });
    await setAccess(o, "areas/own", { base: "private" }, now + 1);
    await refuse(o);
    if (erasedFromTrash) o.store.rows.put([{ id: "row-own", path: ".context/trash/t1/areas/own", kind: "folder", at: now + 2 }]);
    o.store.rows.remove(["row-own"], now + 3);
    // Nothing sent for the row: its name is closed to nobody who makes it again.
    await o.push(now + DAY, { rows: [OPEN], at: now + DAY });
    assert.equal(o.seen("areas/own/x.md"), erasedFromTrash ? "team" : "private");
  });
}

test("an add taken before a later kept drop is not put back on the row", async () => {
  const o = await object(TEAM);
  const now = Date.now();
  await setAccess(o, PLAN, { grantees: [U2] }, now);
  await o.write("ws.write.dropGrantee", { kind: "user", id: "u2", actor: NORA }, now + 1);
  answer(o, (change) => (change.op === "dropGrantee" ? "stopped" : null));
  assert.deepEqual(listOf(o), [], "the drop stands on the object");
  const stale = [{ ...TEAM, grantees: [U2] }];
  for (const later of [DAY, 2 * DAY]) {
    await o.push(now + later, { rows: stale, at: now + later });
    assert.deepEqual(listOf(o), [], `the stale grant is not put back ${later} ms later`);
  }
  assert.equal(kept(o), 1, "only the drop is kept");
});

test("a kept word does not hold the move log's link repair behind", async () => {
  const A = "projects/a/n.md";
  const ARCHIVED = "archive/projects/a/n.md";
  const T = "inbox/t.md";
  const w = await world({ [A]: "[out](../../inbox/t.md)", [T]: "t" });
  const t = w.idAt(T);
  await w.move("projects/a", "archive/projects/a");
  const answer = await w.client.write.access({ path: ARCHIVED, base: "private", actor: { role: "owner", userId: "u1" } });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  await flushMirror(w.raw, async (_workspace, changes) => ({ applied: [], skipped: changes.map((change) => ({ seq: change.seq, reason: "stopped" })) }), () => {});
  const EVER = Number.MAX_SAFE_INTEGER;
  // The kept word stays in unseen (pushes lay it over), but it is not on its way to the control plane.
  assert.equal(w.raw.mirror.unseen(EVER, { coming: true }).length, 0, "no access change is on its way to the control plane");
  assert.equal(w.raw.mirror.unseen(EVER).length, 1, "the kept word still stands over pushes");
  assert.notEqual((await w.client.links.waiting()).behind, true, "the repair is not held behind");
  assert.deepEqual(await w.repair(), { done: true });
  assert.deepEqual(w.opens(ARCHIVED), [t]);
  assert.equal(w.stats().rows, 0, "the log emptied");
});

test("a locally held restriction survives the taken window exactly once", async () => {
  const o = await object(TEAM);
  const now = Date.now();
  const mirror = o.store.mirror;
  await setAccess(o, PLAN, { base: "private" }, now);
  const [item] = mirror.pending();
  // Visibility changes with an audit record still go to Convex. Model an unaudited restriction.
  mirror.drop([item.seq]);
  const { audit, ...record } = item.change.record;
  mirror.enqueue(item.workspaceId, { ...item.change, record }, now);
  let sent = 0;
  await flushMirror(o.store, async () => { sent++; return {}; }, () => {}, () => now);
  assert.equal(sent, 0);
  assert.equal(mirror.unseen(now).length, 1);
  assert.equal(mirror.unseen(now, { coming: true }).length, 0);
  await o.push(now + DAY, { at: now + DAY });
  isPrivate(o, PLAN, "later push");
});
