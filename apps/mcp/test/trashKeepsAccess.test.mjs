/**
 * A note or folder keeps its access through the trash: the Trash list, a restore and what is read after it all go by the
 * access it was trashed with (`treeWrites.js` `restore`, `trashRules.js`).
 *
 * ## Sabotage record
 *
 * Each applied, this file run, the named checks seen failing, then reverted.
 *
 *   the rules not kept after a restore → "a teammate restores a note shared with the team…" and the "rules kept as sent"
 *   cases for a team note and a note shared with one person fail. The held ones do not: they are made private instead.
 *   an emptied folder with a setting removed → "a held folder stays…" fails.
 *   the rule at the trash name not carried to the restored name → the same two "rules kept as sent" cases fail.
 *   only the members' rules carried → "a held folder comes back held to a guest too" fails.
 *   the wider of two rules taken → "the narrower of two rules for one name is kept" fails.
 *   a row no rule names left as its folder is, or the caller not judged again → "a row with a setting that no rule sent
 *   names…" fails.
 *   the files in a folder not judged → "a teammate does not restore a team folder with a held one inside it" fails.
 *   rules newer than the set not told apart → "…between the calls of a push" fails, both.
 *   the folder a note was read by not recorded, or not looked at → the "held by its folder" cases fail.
 *   a restored row not made private → those, and "a note taken out of a trashed folder…", fail.
 *   made private only where it reads wider → "a held note stays held when the folder it came back into is opened" fails.
 *   that change not queued for the control plane → the "held by its folder" cases fail at the push after.
 *   a folder's later setting taken for its earlier one (`settle`) → "…one made there since that the team may open" fails.
 *   every folder gone read as private → "a teammate restores a note of a team folder" fails, all three.
 *   one record for all trashed in an instant → "a team note trashed in one instant with a held one…" fails.
 *   what has no record followed as if its folder stood → "a note in the trash with no record of its folder is its
 *   owner's" fails, all four.
 *   a note's own setting not looked at → "a note shared with the team in a held folder…" fails.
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
const SECOND = "0190aaaa-0000-7000-8000-00000000000c";
const BESIDE = { id: "row-y", noteId: SECOND, path: "areas/inner/y.md", kind: "file", storageKey: `notes/${SECOND}.md`, etag: "e3", at: 1 };
const elsewhere = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });

const listed = (o, who) => trashListPage(o.store.sql, judgeFor(o.store.rows, { ...who, audience: "member" })).items.map((item) => item.path);
const restore = async (o, who, from, to) => await (await serveWrites(o.store, "ws.write.restore", { workspaceId: "ws_one", from, to, ...who }, Date.now())).json();
const trash = (o, path, who = OWNER) => o.write("ws.write.trash", { path, ...who }, 200);

/** `path` stays its owner's: a teammate neither finds nor restores it, its owner does, and it reads private after. */
async function staysHeld(o, trashed, path, note = path) {
  assert.deepEqual(listed(o, TEAMMATE), []);
  assert.deepEqual(await restore(o, TEAMMATE, trashed, path), { ok: false, code: "NOT_FOUND" });
  assert.equal(o.store.rows.byPath(path), null, "nothing moved");
  assert.ok(listed(o, OWNER).includes(path));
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

/** An object with the folder `areas/inner`, held to its owner unless `folder` says otherwise, and two notes in it with no setting. */
async function withInner(folder = FOLDER) {
  const o = await object();
  o.store.rows.put([...INNER, BESIDE]);
  await o.push(110, { rows: [OPEN, HELD, folder] });
  return o;
}
const other = (o, now = 400) => o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, now);
const X = "areas/inner/x.md";

for (const [when, after] of [
  ["renamed", (o) => o.rename("areas/inner", "areas/renamed", 300)],
  ["renamed, and the change taken and sent back", async (o) => {
    await o.rename("areas/inner", "areas/renamed", 300);
    await o.taken();
    await o.push(Date.now(), { rows: [OPEN, HELD, { ...FOLDER, path: "areas/renamed" }], at: Date.now() });
  }],
  ["trashed", (o) => trash(o, "areas/inner")],
  ["trashed, and other access changed", async (o) => {
    await trash(o, "areas/inner");
    await other(o);
  }],
  ["left empty, then trashed", async (o) => {
    await o.write("ws.write.trash", { path: "areas/inner/y.md", ...OWNER }, 250);
    await trash(o, "areas/inner");
  }],
  ["emptied by a move, and the next push without it", async (o) => {
    await o.rename("areas/inner/y.md", "areas/y.md", 300);
    assert.equal(o.store.rows.byPath("areas/inner"), null);
    await o.taken();
    await o.push(Date.now(), { rows: [OPEN, HELD], at: Date.now() });
  }],
  ["gone, and one made there since that the team may open", async (o) => {
    await o.rename("areas/inner/y.md", "areas/y.md", 300);
    await o.taken();
    await o.push(Date.now(), { rows: [OPEN, HELD], at: Date.now() });
    await o.rename("areas/y.md", "areas/inner/y.md", Date.now() + 5);
    await o.write("ws.write.access", { path: "areas/inner", base: "team", actor: NORA }, Date.now() + 10);
  }],
]) {
  test(`a note held by its folder comes back held: the folder ${when}`, async () => {
    const o = await withInner();
    const { to } = await trash(o, X);
    await after(o);
    await staysHeld(o, to, X);
    assert.equal(o.seen(X, "guest"), "private");
    await other(o, Date.now() + 100);
    assert.equal(o.seen(X), "private", "and after the next change");
    await o.push(Date.now() + 1000, { rows: [OPEN, HELD] });
    assert.equal(o.seen(X), "private", "and after a push read before it came back");
  });
}

test("a subfolder held by the folder above it comes back held", async () => {
  const o = await withInner();
  o.store.rows.put([
    { id: "row-sub", path: "areas/inner/sub", kind: "folder", at: 1 },
    { id: "row-z", noteId: "0190aaaa-0000-7000-8000-00000000000d", path: "areas/inner/sub/z.md", kind: "file", storageKey: "notes/z.md", etag: "e4", at: 1 },
  ]);
  const { to } = await trash(o, "areas/inner/sub");
  await trash(o, "areas/inner");
  await staysHeld(o, to, "areas/inner/sub", "areas/inner/sub/z.md");
});

test("two notes trashed in one instant each keep to their own folder", async () => {
  const o = await withInner();
  const { to } = await trash(o, X);
  const second = await trash(o, "areas/plan.md");
  assert.equal(second.to.split("/")[2], to.split("/")[2], "they share a stamp");
  await trash(o, "areas/inner");
  assert.deepEqual(await restore(o, TEAMMATE, to, X), { ok: false, code: "NOT_FOUND" });
  assert.equal((await restore(o, OWNER, second.to, "areas/plan.md")).ok, true);
  assert.deepEqual(await restore(o, TEAMMATE, to, X), { ok: false, code: "NOT_FOUND" });
  assert.equal((await restore(o, OWNER, to, X)).ok, true);
  assert.equal(o.seen(X), "private");
});

test("a team note trashed in one instant with a held one is still the team's", async () => {
  const o = await object({ ...HELD, base: null });
  o.store.rows.put([...INNER, BESIDE]);
  await o.push(110, { rows: [OPEN, FOLDER] });
  await trash(o, X);
  const { to } = await trash(o, "areas/plan.md");
  await o.rename("areas/inner", "areas/renamed", 300);
  assert.equal((await restore(o, TEAMMATE, to, "areas/plan.md")).ok, true);
  assert.equal(o.seen("areas/plan.md"), "team");
});

test("a note shared with the team in a held folder is still the team's once the folder is trashed", async () => {
  const o = await withInner();
  await o.write("ws.write.access", { path: X, base: "team", actor: NORA }, 150);
  const { to } = await trash(o, X);
  await o.write("ws.write.trash", { path: "areas/inner", ...OWNER }, 300);
  await other(o);
  assert.deepEqual(listed(o, TEAMMATE), [X]);
  assert.equal((await restore(o, TEAMMATE, to, X)).ok, true);
  assert.equal(o.seen(X), "team");
});

test("a held note stays held when the folder it came back into is opened", async () => {
  const o = await withInner();
  const { to } = await trash(o, X);
  await trash(o, "areas/inner");
  await o.write("ws.write.access", { path: "areas", base: "private", actor: NORA }, 300);
  assert.equal((await restore(o, OWNER, to, X)).ok, true);
  await o.write("ws.write.access", { path: "areas", base: "team", actor: NORA }, 500);
  assert.equal(o.seen("areas/plan.md"), "private");
  assert.equal(o.seen(X), "private");
});

test("a note taken out of a trashed folder comes back held", async () => {
  const o = await withInner();
  const { to } = await trash(o, "areas/inner");
  assert.deepEqual(await restore(o, TEAMMATE, `${to}/x.md`, X), { ok: false, code: "NOT_FOUND" });
  assert.equal((await restore(o, OWNER, `${to}/x.md`, X)).ok, true);
  assert.equal(o.seen(X), "private");
});

test("a note comes back following a folder that still stands", async () => {
  const o = await withInner();
  const { to } = await trash(o, X);
  assert.equal((await restore(o, OWNER, to, X)).ok, true);
  assert.equal(o.seen(X), "private");
  await o.write("ws.write.access", { path: "areas/inner", base: "team", actor: NORA }, 500);
  assert.equal(o.seen(X), "team", "it took no setting of its own");
});

for (const [when, after] of [
  ["renamed", (o) => o.rename("areas/inner", "areas/renamed", 300)],
  ["trashed", (o) => trash(o, "areas/inner")],
  ["trashed, and other access changed", async (o) => {
    await trash(o, "areas/inner");
    await other(o);
  }],
]) {
  test(`a teammate restores a note of a team folder: the folder ${when}`, async () => {
    const o = await withInner({ ...FOLDER, base: "team" });
    const { to } = await trash(o, X);
    await after(o);
    assert.ok(listed(o, TEAMMATE).includes(X));
    assert.equal((await restore(o, TEAMMATE, to, X)).ok, true);
    assert.equal(o.seen(X), "team");
  });
}

test("a teammate restores a note whose folder its owner has opened since", async () => {
  const o = await withInner();
  const { to } = await trash(o, X);
  await o.write("ws.write.access", { path: "areas/inner", base: "team", actor: NORA }, 300);
  assert.deepEqual(listed(o, TEAMMATE), [X]);
  assert.equal((await restore(o, TEAMMATE, to, X)).ok, true);
  assert.equal(o.seen(X), "team");
});

for (const [what, folder, after] of [
  ["held by its own setting", null, async () => {}],
  ["held by a folder since trashed", FOLDER, (o) => trash(o, "areas/inner")],
]) {
  test(`a note ${what} comes back held between the calls of a push`, async () => {
    const o = folder === null ? await object() : await withInner();
    const path = folder === null ? "areas/plan.md" : X;
    const { to } = await trash(o, path);
    await after(o);
    await o.taken();
    const rows = folder === null ? [OPEN, { ...HELD, path: to }] : [OPEN, HELD];
    const at = Date.now() + 1000;
    await o.push(at, { rows, at, alone: true });
    assert.deepEqual(await restore(o, TEAMMATE, to, path), { ok: false, code: "NOT_FOUND" });
    assert.equal((await restore(o, OWNER, to, path)).ok, true);
    assert.equal(o.seen(path), "private");
    assert.equal(o.seen(path, "guest"), "private");
    if (folder !== null) {
      await o.push(at, { rows, at, alone: true });
      assert.equal(o.seen(path), "private", "and after the rules come again");
    }
    await o.push(at, { rows, at });
    assert.equal(o.seen(path), "private", "and once its set is in");
  });
}

/** What was trashed before the object kept the folder it was read by, or by the control plane: no record of it. */
const unrecorded = (o) => o.store.sql.exec("DELETE FROM ws_trash_covers");

for (const [when, make, path, after] of [
  ["its own setting gone since", () => object(), "areas/plan.md", (o) => o.push(300, { rows: [OPEN], at: Date.now() })],
  ["its folder gone", () => withInner(), X, async (o) => {
    await trash(o, "areas/inner");
    await other(o);
  }],
  ["its folder made again since, for the team", () => withInner(), X, async (o) => {
    await o.rename("areas/inner/y.md", "areas/y.md", 300);
    await o.taken();
    await o.push(Date.now(), { rows: [OPEN, HELD], at: Date.now() });
    await o.rename("areas/y.md", X.replace("x.md", "y.md"), Date.now() + 5);
    await o.write("ws.write.access", { path: "areas/inner", base: "team", actor: NORA }, Date.now() + 10);
  }],
  ["its folder the team's", () => withInner({ ...FOLDER, base: "team" }), X, async () => {}],
]) {
  test(`a note in the trash with no record of its folder is its owner's: ${when}`, async () => {
    const o = await make();
    const { to } = await trash(o, path);
    await after(o);
    unrecorded(o);
    assert.equal(judgeFor(o.store.rows, { ...TEAMMATE, audience: "member" }).sees({ path: to }), false, "nor by its name in the trash");
    await staysHeld(o, to, path);
    assert.equal(o.seen(path, "guest"), "private");
    await o.push(Date.now() + 1000, { rows: [OPEN] });
    assert.equal(o.seen(path), "private", "and after a push read before it came back");
    await o.write("ws.write.access", { path, base: "team", actor: NORA }, Date.now() + 2000);
    assert.equal(o.seen(path), "team", "its owner may open it again");
  });
}

test("a note in the trash with no record of its folder and a team setting of its own is still the team's", async () => {
  const o = await object({ ...HELD, base: "team" });
  const { to } = await trash(o, "areas/plan.md");
  unrecorded(o);
  assert.deepEqual(listed(o, TEAMMATE), ["areas/plan.md"]);
  assert.equal((await restore(o, TEAMMATE, to, "areas/plan.md")).ok, true);
  assert.equal(o.seen("areas/plan.md"), "team");
});

test("a team folder's note trashed with its folder recorded is still the team's", async () => {
  const o = await withInner({ ...FOLDER, base: "team" });
  const { to } = await trash(o, X);
  assert.deepEqual(listed(o, TEAMMATE), [X]);
  assert.equal((await restore(o, TEAMMATE, to, X)).ok, true);
  assert.equal(o.seen(X), "team");
});

/** A later push whose rules this object does not render the same, so it keeps them as sent. */
const sentAsIs = (o, rows, edit = elsewhere) => o.push(300, { rows, at: Date.now(), edit });

test("a team note comes back the team's: rules kept as sent", async () => {
  const o = await object({ ...HELD, base: "team" });
  const { to } = await trash(o, "areas/plan.md");
  await sentAsIs(o, [{ ...OPEN, base: "private" }, { ...HELD, path: to, base: "team" }]);
  assert.equal((await restore(o, TEAMMATE, to, "areas/plan.md")).ok, true);
  assert.equal(o.seen("areas/plan.md"), "team");
});

test("a note shared with one person comes back shared with them: rules kept as sent", async () => {
  const shared = { ...HELD, grantees: [{ kind: "user", id: "u2", role: "view" }] };
  const o = await object(shared);
  const was = o.seen("areas/plan.md");
  assert.ok(!["team", "private"].includes(was));
  const { to } = await trash(o, "areas/plan.md");
  await sentAsIs(o, [OPEN, { ...shared, path: to }]);
  assert.equal((await restore(o, OWNER, to, "areas/plan.md")).ok, true);
  assert.equal(o.seen("areas/plan.md"), was);
});

test("a held folder comes back held to a guest too: rules kept as sent", async () => {
  const guests = { ...OPEN, grantees: [{ kind: "accounts", id: "accounts", role: "view" }] };
  const o = await object();
  o.store.rows.put(INNER);
  await o.push(110, { rows: [guests, HELD, FOLDER] });
  const { to } = await trash(o, "areas/inner");
  await sentAsIs(o, [guests, HELD, { ...FOLDER, path: to }]);
  assert.equal((await restore(o, OWNER, to, "areas/inner")).ok, true);
  assert.equal(o.seen(X, "guest"), "private");
});

test("the narrower of two rules for one name is kept: rules kept as sent", async () => {
  const team = { ...HELD, base: "team" };
  const o = await object(team);
  const { to } = await trash(o, "areas/plan.md");
  await sentAsIs(o, [OPEN, { ...team, path: to }], (rules) => ({ ...elsewhere(rules), notes: [...elsewhere(rules).notes, { path: "areas/plan.md", visibility: "private" }] }));
  assert.equal((await restore(o, OWNER, to, "areas/plan.md")).ok, true);
  assert.equal(o.seen("areas/plan.md"), "private");
});

test("a teammate does not restore a team folder with a held one inside it", async () => {
  const o = await object();
  o.store.rows.put([{ id: "row-outer", path: "areas/outer", kind: "folder", at: 1 }, ...INNER.map((row) => ({ ...row, path: row.path.replace("areas/inner", "areas/outer/inner") }))]);
  await o.push(110, { rows: [OPEN, HELD, { ...FOLDER, path: "areas/outer/inner" }] });
  const { to } = await trash(o, "areas/outer");
  assert.deepEqual(await restore(o, TEAMMATE, to, "areas/outer"), { ok: false, code: "HIDDEN" });
  assert.equal(o.store.rows.byPath("areas/outer"), null, "nothing moved");
  assert.equal((await restore(o, OWNER, to, "areas/outer")).ok, true);
  assert.equal(o.seen("areas/outer/inner/x.md"), "private");
});
