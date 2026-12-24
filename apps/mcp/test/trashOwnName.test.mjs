/**
 * What is in the trash goes by its own setting, and never by the rule of another row that had its name since
 * (`src/workspaceStore/trashOwnName.js`). Made-up ids.
 *
 * ## Sabotage record
 *
 * Each applied, this file run, the named checks seen failing, then reverted.
 *
 *   the Trash list and the restore judged by the rules as held → the note cases fail.
 *   the rules kept after a restore left as held → the folder cases fail at the read after the owner's restore.
 *   the row's own setting not looked at → "…with a setting of its own" fails.
 *   a rule at a name nothing in the trash has taken → "a rule that only narrows…" fails.
 *   every rule at the old name dropped → "a team note just trashed…", among others, fails.
 *   rules looked at with no access set held → "with no access set held…" fails.
 *   a folder judged before the one above it → "a folder's rule is judged under…" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { effectiveVisibility, PrivacyOverrides } from "../src/privacy/engine.js";
import { judgeFor } from "../src/workspaceStore/serve.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { trashListPage } from "../src/workspaceStore/trashList.js";
import { ownNamesOnly } from "../src/workspaceStore/trashOwnName.js";
import { HELD, NEW, NORA, object, OPEN } from "./pushedObject.mjs";

const TEAMMATE = { scope: "team", groups: [], userId: "u2" };
const OWNER = { scope: "private", groups: [], userId: "u1" };
const SECOND = "0190aaaa-0000-7000-8000-00000000000c";
const FOLDER = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
const file = (id, noteId, path) => ({ id, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag: `e-${id}`, at: 1 });
const X = "areas/inner/x.md";
const ROWS = [{ id: "row-inner", path: "areas/inner", kind: "folder", at: 1 }, file("row-x", NEW, X), file("row-y", SECOND, "areas/inner/y.md")];
const setting = (token, path, base) => ({ token, kind: "file", path, base, grantees: [] });
const elsewhere = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
/** Rules that name nothing in the trash, as ones read before it was trashed do not. */
const unnamed = (edit = (rules) => rules) => (rules) => edit({ ...rules, notes: rules.notes.filter((entry) => !entry.path.startsWith(".context/")) });
const partWay = (access) => ({ ...access, moving: 1 });

const listed = (o, who) => trashListPage(o.store.sql, judgeFor(o.store.rows, { ...who, audience: "member" })).items.map((item) => item.trash);
const restore = async (o, who, from, to) => await (await serveWrites(o.store, "ws.write.restore", { workspaceId: "ws_one", from, to, ...who }, Date.now())).json();
const trash = async (o, path, now) => (await o.write("ws.write.trash", { path, ...OWNER }, now)).to;

/** `from` stays its owner's, and is private once its owner has it back. */
async function staysHeld(o, from, to, note = to) {
  assert.ok(!listed(o, TEAMMATE).includes(from));
  assert.equal((await restore(o, TEAMMATE, from, to)).ok, false);
  assert.equal(o.store.rows.byPath(to), null, "nothing moved");
  assert.ok(listed(o, OWNER).includes(from));
  assert.equal((await restore(o, OWNER, from, to)).ok, true);
  assert.equal(o.seen(note), "private");
}

for (const [how, sent] of [["rules kept as sent", { edit: elsewhere }], ["a push part way through a move", { set: partWay }]]) {
  for (const [what, own] of [["held by its folder", []], ["with a setting of its own", [setting(NEW, X, "private")]]]) {
    test(`a held note is not read by the rule of another that had its name since: ${what}, ${how}`, async () => {
      const o = await object();
      o.store.rows.put(ROWS);
      await o.push(110, { rows: [OPEN, HELD, FOLDER, ...own] });
      const first = await trash(o, X, 200);
      await o.rename("areas/inner/y.md", X, 210);
      await o.write("ws.write.access", { path: X, base: "team", actor: NORA }, 220);
      await o.taken();
      await o.push(300, { rows: [OPEN, HELD, FOLDER, ...own.map((row) => ({ ...row, path: first })), setting(SECOND, X, "team")], at: Date.now() + 5000, ...sent, edit: unnamed(sent.edit) });
      assert.equal(o.seen(X), "team");
      const second = await trash(o, X, 400);
      assert.deepEqual(listed(o, TEAMMATE), [second], "the other is still the team's");
      await staysHeld(o, first, X);
    });
  }

  test(`a held folder is not read by the rules of another that had its name since: ${how}`, async () => {
    const o = await object();
    o.store.rows.put([{ id: "row-later", path: "areas/later", kind: "folder", at: 1 }, ...ROWS, file("row-z", "0190aaaa-0000-7000-8000-00000000000d", "areas/later/x.md")]);
    const later = { token: "row-later", kind: "folder", path: "areas/later", base: "team", grantees: [] };
    const z = setting("0190aaaa-0000-7000-8000-00000000000d", "areas/later/x.md", "team");
    await o.push(110, { rows: [OPEN, HELD, FOLDER, later, z] });
    const first = await trash(o, "areas/inner", 200);
    await o.rename("areas/later", "areas/inner", 210);
    await o.taken();
    await o.push(300, { rows: [OPEN, HELD, { ...FOLDER, path: first }, { ...later, path: "areas/inner" }, { ...z, path: X }], at: Date.now() + 5000, ...sent });
    assert.equal(o.seen(X), "team");
    await trash(o, "areas/inner", 400);
    await staysHeld(o, first, "areas/inner", X);
  });
}

test("a held note is not opened to a guest by the rule of another that had its name since", async () => {
  const o = await object();
  o.store.rows.put(ROWS);
  await o.push(110, { rows: [OPEN, HELD, FOLDER] });
  const first = await trash(o, X, 200);
  await o.push(300, { rows: [OPEN, HELD, FOLDER], at: Date.now() + 5000, edit: (rules) => ({ ...rules, notes: [...rules.notes, { path: X, visibility: "team" }] }) });
  assert.equal(o.seen(X, "guest"), "team");
  assert.equal((await restore(o, OWNER, first, X)).ok, true);
  for (const audience of ["member", "guest"]) assert.equal(o.seen(X, audience), "private", audience);
});

test("a team note just trashed is still the team's, by the rule at its old name", async () => {
  const o = await object();
  o.store.rows.put(ROWS);
  await o.push(110, { rows: [OPEN, HELD, FOLDER, setting(NEW, X, "team")], edit: elsewhere });
  const to = await trash(o, X, 200);
  assert.deepEqual(listed(o, TEAMMATE), [to]);
  assert.equal((await restore(o, TEAMMATE, to, X)).ok, true);
  assert.equal(o.seen(X), "team");
});

const live = (rules, notes) => {
  const overrides = new PrivacyOverrides();
  for (const [path, vis] of notes) overrides.set(path, vis);
  return { rules: rules.map(([prefix, vis]) => ({ prefix, vis })), overrides };
};
const reads = (rules, path) => effectiveVisibility(path, rules.rules, rules.overrides);

test("a rule that only narrows is kept, and one at a name in the trash that nothing in it had is not", async () => {
  const o = await object();
  o.store.rows.put(ROWS);
  await o.push(110, { rows: [OPEN, HELD] });
  const to = await trash(o, "areas/inner", 200);
  const settled = ownNamesOnly(o.store.sql, live([["areas", "team"]], [[X, "private"], ["areas/inner/never.md", "private"], ["areas/other.md", "private"]]), "areas/inner", (path) => to + path.slice("areas/inner".length));
  assert.equal(reads(settled, X), "private");
  assert.equal(reads(settled, "areas/inner/never.md"), "team");
  assert.equal(reads(settled, "areas/other.md"), "private", "outside it, nothing changes");
});

test("a folder's rule is judged under the folders above it as they were settled", async () => {
  const o = await object();
  o.store.rows.put([...ROWS, { id: "row-deep", path: "areas/inner/deep", kind: "folder", at: 1 }]);
  await o.push(110, { rows: [OPEN, HELD] });
  const held = live([["areas/inner/deep", "team"], ["areas/inner", "private"], ["areas", "team"]], []);
  assert.equal(reads(ownNamesOnly(o.store.sql, held, "areas/inner", (path) => path), "areas/inner/deep/z.md"), "private");
});

test("with no access set held, the rule is all there is", async () => {
  const o = await object();
  o.store.rows.put(ROWS);
  o.store.sql.exec("DELETE FROM ws_meta WHERE name = 'access:set'");
  const held = live([["areas", "private"]], [[X, "team"]]);
  assert.equal(ownNamesOnly(o.store.sql, held, X, (path) => path), held);
});
