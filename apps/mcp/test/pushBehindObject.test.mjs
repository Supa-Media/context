/**
 * A push the control plane read before it had taken this object's own changes (`src/workspaceStore/pushBehind.js`).
 * The push is newer by its number and older in what it says, so what the object already did has to stand: a note keeps
 * its own rule under its new name, and a note just closed stays closed.
 *
 * Each case makes the object's change, lets in a push read before it, and asks what a member may see. Made-up ids.
 *
 * ## Sabotage record
 *
 * Each applied, this file run, the named checks seen failing, then reverted.
 *
 *   the push not caught up → every "a push arriving…" case, the "renders differently" case and the grant case fail.
 *   compared at live paths → "a private note renamed…" fails, both ways: the object stops deciding access.
 *   queued changes not made again → "just made private", "renamed at once" and the grant case fail.
 *   taken changes forgotten at once → "just made private" and "renamed at once" fail after the change was taken.
 *   every kept change made again, however old → "a push that saw everything…" fails.
 *   moved rows left out where the renderings differ → "rules this object renders differently…" fails.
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
  const push = async (version, { rows = [OPEN, note], pending = [], at = 1, edit = (rules) => rules } = {}) => {
    const access = { version, rows, pending, accounts: false, sealsChats: false, moving: 0 };
    const rules = { member: edit(rulesOf(access, "member")), guest: edit(rulesOf(access, "guest")) };
    const response = await serveWorkspaceStore(store, new Request("https://ws.test/call", {
      method: "POST",
      headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
      body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at, rules, access }),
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
  const when = landed ? "after the change was taken" : "while the change waits";

  test(`a private note renamed in a team folder stays private, a push arriving ${when}`, async () => {
    const o = await object();
    await o.rename("areas/plan.md", "areas/offer.md", 200);
    if (landed) await o.taken();
    await o.push(300);
    assert.equal(o.seen("areas/offer.md"), "private");
    // And the object goes on deciding: it is not left asking the control plane.
    await o.write("ws.write.access", { path: "areas/offer.md", base: "team", actor: NORA }, 400);
    assert.equal(o.seen("areas/offer.md"), "team");
  });

  test(`a private folder renamed in a team folder keeps its notes private, a push arriving ${when}`, async () => {
    const o = await object();
    const inner = { token: "row-inner", kind: "folder", path: "areas/inner", base: "private", grantees: [] };
    o.store.rows.put([{ id: "row-inner", path: "areas/inner", kind: "folder", at: 1 }, { id: "row-x", noteId: NEW, path: "areas/inner/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    await o.push(110, { rows: [OPEN, HELD, inner] });
    await o.rename("areas/inner", "areas/closed", 200);
    if (landed) await o.taken();
    await o.push(300, { rows: [OPEN, HELD, inner] });
    assert.equal(o.seen("areas/closed/x.md"), "private");
  });

  test(`a private note moved into a team folder stays private, a push arriving ${when}`, async () => {
    const o = await object();
    o.store.rows.put([{ id: "row-own", path: "own", kind: "folder", at: 1 }, { id: "row-x", noteId: NEW, path: "own/x.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 }]);
    // Private by its folder alone: the move gives it a rule of its own, which the push has not seen.
    await o.rename("own/x.md", "areas/x.md", Date.now());
    if (landed) await o.taken();
    await o.push(Date.now() + 1000, { at: Date.now() - 50 });
    assert.equal(o.seen("areas/x.md"), "private");
  });

  test(`a note just made private stays private, a push arriving ${when}`, async () => {
    const o = await object({ ...HELD, base: "team" });
    await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, Date.now());
    const read = Date.now() - 50;
    if (landed) await o.taken();
    await o.push(Date.now() + 1000, { at: read });
    assert.equal(o.seen("areas/plan.md"), "private");
  });

  test(`a new private note renamed at once stays private, a push arriving ${when}`, async () => {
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

test("rules this object renders differently are kept as sent, and a renamed note keeps its own among them", async () => {
  const o = await object();
  await o.rename("areas/plan.md", "areas/offer.md", 200);
  const edit = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
  await o.push(300, { edit });
  assert.equal(o.store.access.parity().audiences.member.equal, false);
  assert.equal(o.seen("areas/offer.md"), "private");
  assert.equal(o.seen("areas/other.md"), "private");
});

test("where the renderings differ, a note whose access changed here since is closed", async () => {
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

test("a renamed note can be made private again at once, by the object or by the control plane", async () => {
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

test("a push that saw everything is kept as it came, and an old change never undoes a later one", async () => {
  const o = await object({ ...HELD, base: "team" });
  const now = Date.now();
  await o.write("ws.write.access", { path: "areas/plan.md", base: "private", actor: NORA }, now);
  await o.taken();
  // The control plane took it, then its owner opened the note again there.
  await o.push(now + 5000, { at: Date.now() + 2000 });
  assert.equal(o.seen("areas/plan.md"), "team");
});

test("a grant taken back here stays taken back when a push had not seen it", async () => {
  const list = [{ kind: "user", id: "u2", role: "view" }, { kind: "user", id: "u3", role: "view" }];
  const o = await object({ ...HELD, grantees: list });
  await o.write("ws.write.access", { path: "areas/plan.md", grantees: [list[1]], actor: NORA }, Date.now());
  await o.push(Date.now() + 1000);
  assert.deepEqual(o.store.access.set().rows.find((row) => row.token === NOTE).grantees.map((grantee) => grantee.id), ["u3"]);
});
