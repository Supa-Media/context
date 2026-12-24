/**
 * A note or folder keeps its access through the trash: the Trash list, a restore and what is read after it all go by the
 * access it was trashed with (`treeWrites.js` `restore`, `trashRules.js`).
 *
 * ## Sabotage record
 *
 * Each applied, this file run, the named checks seen failing, then reverted.
 *
 *   judged by the live rules, not as trashed → "a teammate restores a note shared with the team…" fails.
 *   the rules not kept after a restore → every "a held note comes back held" case but the first, and the held folder, fail.
 *   an emptied folder with a setting removed → "a held folder stays…" fails.
 *   the rules sent not carried to the restored name → "…rules kept as sent" fails.
 *   a row no rule names left as its folder is, or the caller not judged again → "a row with a setting that no rule sent
 *   names…" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { judgeFor } from "../src/workspaceStore/serve.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { trashListPage } from "../src/workspaceStore/trashList.js";
import { HELD, NEW, NORA, object, OPEN } from "./pushedObject.mjs";

const TEAMMATE = { scope: "team", groups: [], userId: "u2" };
const OWNER = { scope: "private", groups: [], userId: "u1" };
const FOLDER = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
const INNER = [
  { id: "row-inner", path: "areas/inner", kind: "folder", at: 1 },
  { id: "row-x", noteId: NEW, path: "areas/inner/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 },
];
const elsewhere = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });

const listed = (o, who) => trashListPage(o.store.sql, judgeFor(o.store.rows, { ...who, audience: "member" })).items.map((item) => item.path);
const restore = async (o, who, from, to) => await (await serveWrites(o.store, "ws.write.restore", { workspaceId: "ws_one", from, to, ...who }, Date.now())).json();
const trash = (o, path, who = OWNER) => o.write("ws.write.trash", { path, ...who }, 200);

/** `path` stays its owner's: a teammate neither finds nor restores it, its owner does, and it reads private after. */
async function staysHeld(o, trashed, path, note = path) {
  assert.deepEqual(listed(o, TEAMMATE), []);
  assert.deepEqual(await restore(o, TEAMMATE, trashed, path), { ok: false, code: "NOT_FOUND" });
  assert.equal(o.store.rows.byPath(path), null, "nothing moved");
  assert.deepEqual(listed(o, OWNER), [path]);
  assert.equal((await restore(o, OWNER, trashed, path)).ok, true);
  assert.equal(o.seen(note), "private");
}

for (const [when, after] of [
  ["rules as they were", async () => {}],
  ["rules rendered again", async (o) => await o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, 300)],
  ["an earlier push", async (o) => await o.push(300, { rows: [OPEN, HELD] })],
  ["a later push", async (o, to) => await o.push(300, { rows: [OPEN, { ...HELD, path: to }], at: Date.now() })],
  ["rules kept as sent", async (o, to) => await o.push(300, { rows: [OPEN, { ...HELD, path: to }], at: Date.now(), edit: elsewhere })],
]) {
  test(`a held note comes back held: ${when}`, async () => {
    const o = await object();
    const { to } = await trash(o, "areas/plan.md");
    await after(o, to);
    await staysHeld(o, to, "areas/plan.md");
    await o.push(Date.now() + 1000, { rows: [OPEN, { ...HELD, path: to }] });
    assert.equal(o.seen("areas/plan.md"), "private");
  });
}

test("a held folder comes back held, with what is in it", async () => {
  const o = await object();
  o.store.rows.put(INNER);
  await o.push(110, { rows: [OPEN, HELD, FOLDER] });
  const { to } = await trash(o, "areas/inner");
  await o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, 300);
  await staysHeld(o, to, "areas/inner", "areas/inner/x.md");
});

test("a held folder stays when its last note is trashed", async () => {
  const o = await object();
  o.store.rows.put(INNER);
  await o.push(110, { rows: [OPEN, HELD, FOLDER] });
  const { to } = await trash(o, "areas/inner/x.md");
  assert.notEqual(o.store.rows.byPath("areas/inner"), null);
  await o.taken();
  await o.push(300, { rows: [OPEN, HELD, FOLDER], at: Date.now() });
  await staysHeld(o, to, "areas/inner/x.md");
});

test("a folder with no setting of its own still goes when its last note is trashed", async () => {
  const o = await object();
  o.store.rows.put(INNER);
  await trash(o, "areas/inner/x.md");
  assert.equal(o.store.rows.byPath("areas/inner"), null);
});

test("a teammate still finds and restores what they could open", async () => {
  const o = await object({ ...HELD, base: "team" });
  const { to } = await trash(o, "areas/plan.md", TEAMMATE);
  await o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, 300);
  assert.deepEqual(listed(o, TEAMMATE), ["areas/plan.md"]);
  assert.equal((await restore(o, TEAMMATE, to, "areas/plan.md")).ok, true);
  assert.equal(o.seen("areas/plan.md"), "team");
});

test("a teammate restores a note shared with the team out of a held folder", async () => {
  const o = await object();
  o.store.rows.put(INNER);
  await o.push(110, { rows: [OPEN, HELD, FOLDER, { token: NEW, kind: "file", path: "areas/inner/x.md", base: "team", grantees: [] }] });
  const { to } = await trash(o, "areas/inner/x.md", TEAMMATE);
  await o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, 300);
  assert.deepEqual(listed(o, TEAMMATE), ["areas/inner/x.md"]);
  assert.equal((await restore(o, TEAMMATE, to, "areas/inner/x.md")).ok, true);
  assert.equal(o.seen("areas/inner/x.md"), "team");
});

test("a row with a setting that no rule sent names is its owner's until the next push", async () => {
  const o = await object();
  const { to } = await trash(o, "areas/plan.md");
  await o.push(300, { rows: [OPEN, { ...HELD, path: to }], at: Date.now(), edit: (rules) => ({ ...elsewhere(rules), notes: [{ path: "areas/other.md", visibility: "private" }] }) });
  assert.deepEqual(await restore(o, TEAMMATE, to, "areas/plan.md"), { ok: false, code: "NOT_FOUND" });
  assert.equal(o.store.rows.byPath("areas/plan.md"), null, "nothing moved");
  assert.equal((await restore(o, OWNER, to, "areas/plan.md")).ok, true);
  assert.equal(o.seen("areas/plan.md"), "private");
});
