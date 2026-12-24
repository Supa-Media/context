/**
 * A push laid under what the object has already done (`src/workspaceStore/pushBehind.js`): rows, rules and the access
 * set end up agreeing with the tree, and laying the object's changes over a push only ever takes access away.
 * Made-up ids.
 *
 * ## Sabotage record
 *
 * Each applied, this file run, the named checks seen failing, then reverted.
 *
 *   the object's changes not laid over → most cases fail, "a note's new setting is kept" and "a person dropped here" among them.
 *   a change laid over whatever its effect → "the control plane's narrower setting…", "a return to inherit…" and "a last
 *   grantee…" fail.
 *   every word laid over, not the last → "only the last word…" fails.
 *   added people laid over too → "the control plane's shorter list…" fails.
 *   a dropped person not laid over → "a person dropped here…" fails.
 *   the rules sent kept whole where the renderings differ → "a new note takes nothing…" and six more fail.
 *   rules kept without their set not caught up, refused or still to come → "rules kept without their set…" fails.
 *   a clock margin of one second → "…where the control plane's clock is ahead" fails.
 *   no end to asking → "a fresh push is asked for only where one is wanted…" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { effectiveVisibility, PrivacyOverrides } from "../src/privacy/engine.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { flushMirror } from "../src/workspaceStore/mirrorFlush.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { withChatSeal } from "./helpers/chatSeal.mjs";

const WS = "ws_one";
const NOTE = "0190aaaa-0000-7000-8000-00000000000a";
const NEW = "0190aaaa-0000-7000-8000-00000000000b";
const NORA = { role: "owner", userId: "u1" };
const OPEN = { token: "row-areas", kind: "folder", path: "areas", base: "team", grantees: [] };
const HELD = { token: NOTE, kind: "file", path: "areas/plan.md", base: "private", grantees: [] };

const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

/** The rules the control plane sends beside a set: every row at the path it holds it at, a private wait included. */
function rulesOf(set, audience) {
  const waiting = set.pending.filter((entry) => entry.base === "private").map((entry) => ({ path: entry.path, noteId: "", kind: entry.kind, base: "private", grantees: [] }));
  const rows = set.rows.map((row) => ({ path: row.path, noteId: row.token, kind: row.kind, grantees: row.grantees, ...(row.base ? { base: row.base } : {}) }));
  const { rules, overrides } = renderAccess(withChatSeal([...rows, ...waiting]), audience);
  return {
    etag: `rows:0.${set.version}`,
    accessVersion: set.version,
    folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort(byKey("prefix")),
    notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort(byKey("path")),
  };
}

/** A workspace object holding the team folder `areas` and the note `areas/plan.md` in it, with the control plane's first push. */
async function object(note = HELD) {
  const { sql, transact } = durableSqlite();
  const store = {
    sql, transact, rows: workspaceRows(sql), access: workspaceAccess(sql), mirror: mirrorOutbox(sql), objects: texObjects(sql),
    flushMirror: async () => ({ done: true }), mirrorSoon() {},
  };
  store.rows.setHome("object");
  store.rows.put([
    { id: "row-areas", path: "areas", kind: "folder", at: 1 },
    { id: "row-plan", noteId: NOTE, path: "areas/plan.md", kind: "file", storageKey: `notes/${NOTE}.md`, etag: "e1", at: 1 },
  ]);
  const push = async (version, { rows = [OPEN, note], pending = [], at = 1, edit = (rules) => rules, set = (access) => access, alone = false } = {}) => {
    const access = { version, rows, pending, accounts: false, sealsChats: false, moving: 0 };
    const rules = { member: edit(rulesOf(access, "member")), guest: edit(rulesOf(access, "guest")) };
    const response = await serveWorkspaceStore(store, new Request("https://ws.test/call", {
      method: "POST",
      headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
      body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at, rules, ...(alone ? {} : { access: set(access) }) }),
    }));
    assert.equal(response.status, 200);
    return await response.json();
  };
  const write = async (op, fields, now) => {
    const answer = await (await serveWrites(store, op, { workspaceId: WS, ...fields }, now)).json();
    assert.equal(answer.ok, true, JSON.stringify(answer));
    return answer;
  };
  const rename = (from, to, now) => write("ws.write.move", { from, to, scope: "private", groups: [], userId: "u1" }, now);
  /** What the rules a read is judged by say of `path`. */
  const seen = (path, audience = "member") => {
    const held = store.rows.rules(audience);
    const overrides = new PrivacyOverrides();
    for (const entry of held.notes) overrides.set(entry.path, entry.visibility);
    return effectiveVisibility(path, held.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides);
  };
  /** The control plane takes everything queued. */
  const taken = () => flushMirror(store, async (_workspace, changes) => ({ applied: changes.map((change) => change.seq), skipped: [] }), () => {});
  await push(100);
  return { store, push, write, rename, seen, taken };
}

for (const landed of [false, true]) {
  const when = landed ? "taken" : "waiting";

  test(`a renamed note keeps its setting (${when})`, async () => {
    const o = await object();
    await o.rename("areas/plan.md", "areas/offer.md", 200);
    if (landed) await o.taken();
    await o.push(300);
    assert.equal(o.seen("areas/offer.md"), "private");
    // And the object goes on deciding: it is not left asking the control plane.
    await o.write("ws.write.access", { path: "areas/offer.md", base: "team", actor: NORA }, 400);
    assert.equal(o.seen("areas/offer.md"), "team");
  });

  test(`a renamed folder keeps its setting (${when})`, async () => {
    const o = await object();
    const inner = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
    o.store.rows.put([{ id: "row-inner", path: "areas/inner", kind: "folder", at: 1 }, { id: "row-x", noteId: NEW, path: "areas/inner/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    await o.push(110, { rows: [OPEN, HELD, inner] });
    await o.rename("areas/inner", "areas/closed", 200);
    if (landed) await o.taken();
    await o.push(300, { rows: [OPEN, HELD, inner] });
    assert.equal(o.seen("areas/closed/x.md"), "private");
  });

  test(`a moved note keeps its setting (${when})`, async () => {
    const o = await object();
    o.store.rows.put([{ id: "row-own", path: "own", kind: "folder", at: 1 }, { id: "row-x", noteId: NEW, path: "own/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    // Private by its folder alone: the move gives it a rule of its own, which the push has not seen.
    await o.rename("own/x.md", "areas/x.md", Date.now());
    if (landed) await o.taken();
    await o.push(Date.now() + 1000, { at: Date.now() - 50 });
    assert.equal(o.seen("areas/x.md"), "private");
  });

  test(`a note's new setting is kept (${when})`, async () => {
    const o = await object({ ...HELD, base: "team" });
    await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, Date.now());
    const read = Date.now() - 50;
    if (landed) await o.taken();
    await o.push(Date.now() + 1000, { at: read });
    assert.equal(o.seen("areas/plan.md"), "private");
  });

  test(`a new note's setting is kept through a rename (${when})`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, now);
    await o.write("ws.write.adopt", { path: "areas/new.md", noteId: NEW, key: `notes/${NEW}.md`, etag: "e3", at: now, tier: "private" }, now + 1);
    await o.rename("areas/new.md", "areas/newer.md", now + 2);
    if (landed) await o.taken();
    // Read once the wait had reached the control plane and before the note's row had.
    await o.push(now + 1000, { at: now - 50, pending: [{ path: "areas/new.md", kind: "file", base: "private", at: now }] });
    assert.equal(o.seen("areas/newer.md"), "private");
  });
}

for (const landed of [false, true]) for (const [how, to] of [["renamed", "areas/later"], ["moved", "projects/inner"]]) for (const differs of [false, true]) {
  test(`a folder ${how} with a held note in it (${landed ? "taken" : "waiting"}${differs ? ", renderings differ" : ""})`, async () => {
    const edit = (rules) => (differs ? { ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] } : rules);
    const o = await object();
    const held = { token: NEW, kind: "file", path: "areas/inner/x.md", base: "private", grantees: [] };
    const rows = [OPEN, HELD, { ...OPEN, token: "row-projects", path: "projects" }, held];
    o.store.rows.put([
      { id: "row-projects", path: "projects", kind: "folder", at: 1 },
      { id: "row-inner", path: "areas/inner", kind: "folder", at: 1 },
      { id: "row-x", noteId: NEW, path: held.path, kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 },
    ]);
    await o.push(110, { rows });
    await o.rename("areas/inner", to, 200);
    assert.equal(o.seen(`${to}/x.md`), "private");
    if (landed) await o.taken();
    await o.push(300, { rows, edit });
    assert.equal(o.seen(`${to}/x.md`), "private");
    assert.equal(o.seen(`${to}/y.md`), "team");
  });
}

test("rules rendered differently here are kept as sent, a renamed note's among them", async () => {
  const o = await object();
  await o.rename("areas/plan.md", "areas/offer.md", 200);
  const edit = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
  await o.push(300, { edit });
  assert.equal(o.store.access.parity().audiences.member.equal, false);
  assert.equal(o.seen("areas/offer.md"), "private");
  assert.equal(o.seen("areas/other.md"), "private");
});

test("rules rendered differently here take this object's newer settings", async () => {
  const edit = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
  const o = await object({ ...HELD, base: "team" });
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.write("ws.write.access", { path: "areas/new.md", base: "private", actor: NORA }, now + 1);
  await o.write("ws.write.adopt", { path: "areas/new.md", noteId: NEW, key: `notes/${NEW}.md`, etag: "e3", at: now, tier: "private" }, now + 2);
  await o.rename("areas/plan.md", "areas/offer.md", now + 3);
  await o.rename("areas/new.md", "areas/newer.md", now + 4);
  await o.push(now + 1000, { edit });
  for (const path of ["areas/offer.md", "areas/newer.md"]) assert.equal(o.seen(path), "private", path);
});

test("a renamed note takes its next setting, made here or by the control plane", async () => {
  const o = await object({ ...HELD, base: "team" });
  await o.rename("areas/plan.md", "areas/offer.md", 200);
  await o.push(300, { rows: [OPEN, { ...HELD, base: "team" }] });
  assert.equal(o.seen("areas/offer.md"), "team");
  await o.write("ws.write.access", { path: "areas/offer.md", base: "private", actor: NORA }, 400);
  assert.equal(o.seen("areas/offer.md"), "private");
  // The control plane closes it, still holding its old name.
  const other = await object({ ...HELD, base: "team" });
  await other.rename("areas/plan.md", "areas/offer.md", 200);
  await other.push(300, { rows: [OPEN, HELD] });
  assert.equal(other.seen("areas/offer.md"), "private");
});

test("a push read after everything is kept as it came", async () => {
  const o = await object({ ...HELD, base: "team" });
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.taken();
  // The control plane took it, then its owner opened the note again there.
  await o.push(now + 5000, { at: Date.now() + 3000 });
  assert.equal(o.seen("areas/plan.md"), "team");
});

test("a grant taken back here stays taken back", async () => {
  const list = [{ kind: "user", id: "u2", role: "view" }, { kind: "user", id: "u3", role: "view" }];
  const o = await object({ ...HELD, grantees: list });
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [list[1]], actor: NORA }, Date.now());
  await o.push(Date.now() + 1000);
  assert.deepEqual(o.store.access.set().rows.find((row) => row.token === NOTE).grantees.map((grantee) => grantee.id), ["u3"]);
});

const differs = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
const TEAM_HELD = { ...HELD, base: "team" };
const U2 = { kind: "user", id: "u2", role: "view" };
const listOf = (o, token = NOTE) => o.store.access.set().rows.find((row) => row.token === token)?.grantees.map((grantee) => grantee.id) ?? [];
const asked = (o) => o.store.mirror.pending().filter((item) => item.change.op === "narrowBases" && item.change.record.rows.length === 0).length;

for (const landed of [false, true]) for (const edit of [(rules) => rules, differs]) {
  const when = `${landed ? "taken" : "waiting"}${edit === differs ? ", rendered differently" : ""}`;
  const later = async (o) => {
    if (landed) await o.taken();
    return { at: Date.now() + 400, edit };
  };

  test(`the control plane's narrower setting stands over one made here (${when})`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/plan.md", base: "team", actor: NORA }, now);
    await o.push(now + 1000, await later(o));
    assert.equal(o.seen("areas/plan.md"), "private");
    assert.equal(asked(o), 1, "a fresh push is asked for");
  });

  test(`the control plane's shorter list stands over one made here (${when})`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/plan.md", grantees: [U2], actor: NORA }, now);
    assert.deepEqual(listOf(o), ["u2"]);
    await o.push(now + 1000, await later(o));
    assert.deepEqual(listOf(o), []);
    assert.equal(o.seen("areas/plan.md"), "private");
  });

  test(`a waiting setting made here never replaces a narrower one (${when})`, async () => {
    const o = await object();
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/new.md", base: "team", actor: NORA }, now);
    await o.push(now + 1000, { ...(await later(o)), pending: [{ path: "areas/new.md", kind: "file", base: "private", at: now }] });
    assert.equal(o.seen("areas/new.md"), "private");
  });

  test(`a return to inherit is judged by its effect (${when})`, async () => {
    const folder = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
    const inner = { token: NEW, kind: "file", path: "areas/inner/x.md", base: "team", grantees: [] };
    const o = await object();
    o.store.rows.put([{ id: "row-inner", path: "areas/inner", kind: "folder", at: 1 }, { id: "row-x", noteId: NEW, path: "areas/inner/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    const rows = [OPEN, HELD, folder, inner];
    await o.push(110, { rows });
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/inner/x.md", base: "inherit", actor: NORA }, now);
    await o.write("ws.write.access", { path: "areas/plan.md", base: "inherit", actor: NORA }, now + 1);
    assert.equal(o.seen("areas/plan.md"), "team");
    await o.push(now + 1000, { ...(await later(o)), rows });
    assert.equal(o.seen("areas/inner/x.md"), "private", "narrower here, so kept");
    assert.equal(o.seen("areas/plan.md"), "private", "wider here, so left out");
  });

  test(`a last grantee taken away here never leaves a row wider than it was sent (${when})`, async () => {
    const shared = { ...HELD, base: null, grantees: [U2] };
    const o = await object(shared);
    const now = Date.now();
    await o.write("ws.write.access", { path: "areas/plan.md", grantees: [], actor: NORA }, now);
    await o.push(now + 1000, await later(o));
    assert.deepEqual(listOf(o), []);
    assert.equal(o.seen("areas/plan.md"), "private");
  });

  test(`a person dropped here stays dropped (${when})`, async () => {
    const o = await object({ ...HELD, grantees: [U2] });
    const now = Date.now();
    await o.write("ws.write.dropGrantee", { kind: "user", id: "u2", actor: NORA }, now);
    await o.push(now + 1000, await later(o));
    assert.deepEqual(listOf(o), []);
  });

  test(`a new note takes nothing from the note whose name it has (${when})`, async () => {
    const o = await object();
    const rows = [OPEN, HELD, { token: "row-priv", kind: "folder", path: "areas/priv", base: "private", grantees: [] }, { token: NEW, kind: "file", path: "areas/priv/b.md", base: "team", grantees: [] }];
    o.store.rows.put([{ id: "row-priv", path: "areas/priv", kind: "folder", at: 1 }, { id: "row-b", noteId: NEW, path: "areas/priv/b.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    await o.push(110, { rows });
    await o.rename("areas/priv/b.md", "areas/priv/c.md", 200);
    assert.equal(o.seen("areas/priv/b.md"), "private");
    await o.push(Date.now() + 1000, { ...(await later(o)), rows });
    assert.equal(o.seen("areas/priv/b.md"), "private");
  });

  test(`several notes moved in one call, and one archived, keep their settings (${when})`, async () => {
    const o = await object();
    const two = { token: NEW, kind: "file", path: "areas/two.md", base: "private", grantees: [] };
    const rows = [OPEN, HELD, two, { ...OPEN, token: "row-archive", path: "archive" }];
    o.store.rows.put([{ id: "row-two", noteId: NEW, path: "areas/two.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }, { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 }]);
    await o.push(110, { rows });
    const who = { scope: "private", groups: [], userId: "u1" };
    await o.write("ws.write.moveMany", { moves: [{ from: "areas/plan.md", to: "areas/plan-b.md" }, { from: "areas/two.md", to: "areas/two-b.md" }], ...who }, 200);
    const filed = await o.write("ws.write.move", { from: "areas/two-b.md", archive: { root: "archive", roots: ["archive"] }, ...who }, 201);
    await o.push(Date.now() + 1000, { ...(await later(o)), rows });
    for (const path of ["areas/plan-b.md", filed.to]) assert.equal(o.seen(path), "private", path);
  });
}

test("rules kept without their set, refused or still to come, keep a renamed note's setting", async () => {
  const twice = (access) => ({ ...access, rows: [...access.rows, access.rows[0]] });
  for (const sent of [{ set: twice }, { alone: true }]) {
    const o = await object();
    await o.rename("areas/plan.md", "areas/offer.md", 200);
    await o.push(300, sent);
    assert.equal(o.seen("areas/offer.md"), "private");
    assert.equal(asked(o), 0);
    // The set, when it comes; and rules that have the rename are kept as sent.
    await o.push(300);
    assert.equal(o.seen("areas/offer.md"), "private");
    await o.push(400, { ...sent, rows: [OPEN, { ...TEAM_HELD, path: "areas/offer.md" }] });
    assert.equal(o.seen("areas/offer.md"), "team");
  }
});

test("a setting made here is kept where the control plane's clock is ahead", async () => {
  const o = await object(TEAM_HELD);
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.taken();
  await o.push(now + 1000, { at: Date.now() + 1500 });
  assert.equal(o.seen("areas/plan.md"), "private");
});

test("only the last word on a row is laid over: one closed, shared and opened again here is as the push has it", async () => {
  const o = await object(TEAM_HELD);
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [U2], actor: NORA }, now + 1);
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [], actor: NORA }, now + 2);
  await o.write("ws.write.access", { path: "areas/plan.md", base: "team", grantees: [U2], actor: NORA }, now + 3);
  await o.taken();
  const answer = await o.push(now + 1000, { rows: [OPEN, { ...TEAM_HELD, grantees: [U2] }], at: Date.now() });
  assert.equal(o.seen("areas/plan.md"), "team");
  assert.deepEqual(listOf(o), ["u2"]);
  assert.equal(answer.access.asks, undefined);
});

test("a fresh push is asked for only where one is wanted, and only so many times in a row", async () => {
  const o = await object();
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "team", actor: NORA }, now);
  const answer = await o.push(now + 1000, { rows: [OPEN, TEAM_HELD], at: now - 50 });
  assert.equal(answer.access.asks, undefined, "this push has the change");
  assert.equal(o.seen("areas/plan.md"), "team");
  for (let n = 2; n < 10; n += 1) await o.push(now + n * 1000, { at: now - 50 });
  assert.equal(asked(o), 5);
  await o.push(now + 11_000, { rows: [OPEN, TEAM_HELD], at: now - 50 });
  await o.push(now + 12_000, { at: now - 50 });
  assert.equal(asked(o), 6, "counted afresh once a push needed no other");
});
