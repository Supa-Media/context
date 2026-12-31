/**
 * Between the calls of one push the rules are kept and their access set is still to come. Until it lands the workspace
 * object leaves access changes and moves to the control plane, as it does for a set it refused
 * (`src/workspaceStore/accessWrite.js` `judgingSet`). Made-up ids.
 *
 * ## Sabotage record
 *
 * Applied, this file run, the named checks seen failing, then reverted.
 *
 *   the set's age not looked at → every case but the last fails.
 *   a set as old as the rules refused too → the last case fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { HELD, NEW, NORA, object, OPEN } from "./pushedObject.mjs";

const FOLDER = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
const ROWS = [
  { id: "row-inner", path: "areas/inner", kind: "folder", at: 1 },
  { id: "row-x", noteId: NEW, path: "areas/inner/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 },
];
const SETS = [OPEN, HELD, FOLDER];

/** An object with a private note and a private folder in a team folder, whose rules are newer than its set. */
async function between() {
  const o = await object();
  o.store.rows.put(ROWS);
  await o.push(110, { rows: SETS });
  await o.push(300, { rows: SETS, at: Date.now() + 5000, alone: true });
  return o;
}
const ask = async (o, op, fields, now = 400) => await (await serveWrites(o.store, op, { workspaceId: "ws_one", ...fields }, now)).json();
const rename = (from, to) => ({ from, to, scope: "private", groups: [], userId: "u1" });

for (const [what, from, to, note] of [
  ["a held note", "areas/plan.md", "areas/offer.md", "areas/offer.md"],
  ["a held folder", "areas/inner", "areas/later", "areas/later/x.md"],
]) {
  for (const now of [250, 400]) {
    test(`a rename of ${what} between the calls of a push is left to the control plane (${now < 300 ? "clock behind" : "clock ahead"})`, async () => {
      const o = await between();
      assert.deepEqual(await ask(o, "ws.write.move", rename(from, to), now), { ok: false, code: "NOT_READY" });
      assert.notEqual(o.store.rows.byPath(from), null, "nothing moved");
      assert.equal(o.seen(from), "private");
      // Its set lands: the object decides again.
      await o.push(300, { rows: SETS, at: Date.now() + 5000 });
      assert.equal((await ask(o, "ws.write.move", rename(from, to), now)).ok, true);
      assert.equal(o.seen(note), "private");
    });
  }
}

test("a batch of moves between the calls of a push is left to the control plane, all of it", async () => {
  const o = await between();
  const { scope, groups, userId } = rename();
  const moves = [["areas/plan.md", "areas/offer.md"], ["areas/inner", "areas/later"]].map(([from, to]) => ({ from, to }));
  assert.deepEqual(await ask(o, "ws.write.moveMany", { moves, scope, groups, userId }), { ok: false, code: "NOT_READY", index: 0, moved: 0 });
  for (const { from, to } of moves) {
    assert.notEqual(o.store.rows.byPath(from), null, from);
    assert.equal(o.store.rows.byPath(to), null, to);
    assert.equal(o.seen(from), "private", from);
  }
});

test("a rename back between the calls of a push is left to the control plane", async () => {
  const o = await object();
  await o.rename("areas/plan.md", "areas/offer.md", 200);
  const there = [OPEN, { ...HELD, path: "areas/offer.md" }];
  await o.push(300, { rows: there, at: Date.now() + 5000, alone: true });
  assert.deepEqual(await ask(o, "ws.write.move", rename("areas/offer.md", "areas/plan.md")), { ok: false, code: "NOT_READY" });
  assert.equal(o.seen("areas/offer.md"), "private");
  await o.push(300, { rows: there, at: Date.now() + 5000 });
  assert.equal((await ask(o, "ws.write.move", rename("areas/offer.md", "areas/plan.md"))).ok, true);
  assert.equal(o.seen("areas/plan.md"), "private");
});

test("a change to one note between the calls of a push leaves what those rules say of the others", async () => {
  const o = await object({ ...HELD, base: "team" });
  o.store.rows.put(ROWS);
  await o.push(110, { rows: [OPEN, { ...HELD, base: "team" }, FOLDER] });
  await o.push(300, { rows: SETS, at: Date.now() + 5000, alone: true });
  assert.equal(o.seen("areas/plan.md"), "private");
  for (const path of ["areas/inner/x.md", "areas/new.md"]) {
    assert.deepEqual(await ask(o, "ws.write.access", { path, base: "private", actor: NORA }), { ok: false, code: "NOT_READY" }, path);
  }
  assert.equal(o.seen("areas/plan.md"), "private");
});

test("once its set is held, at the same version, the object decides", async () => {
  const o = await between();
  await o.push(300, { rows: SETS, at: Date.now() + 5000 });
  assert.equal((await ask(o, "ws.write.access", { path: "areas/new.md", base: "private", actor: NORA })).ok, true);
  assert.equal(o.seen("areas/plan.md"), "private");
});
