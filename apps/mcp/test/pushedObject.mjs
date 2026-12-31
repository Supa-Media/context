/**
 * A workspace object with the control plane's pushes under a test's hand: what it holds, what is pushed to it, and what a
 * reader may see after. Made-up ids. Used by `pushBehindObject.test.mjs` and `trashKeepsAccess.test.mjs`.
 */

import assert from "node:assert/strict";

import { effectiveVisibility, PrivacyOverrides } from "../src/privacy/engine.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { withChatSeal } from "./helpers/chatSeal.mjs";

export const WS = "ws_one";
export const NOTE = "0190aaaa-0000-7000-8000-00000000000a";
export const NEW = "0190aaaa-0000-7000-8000-00000000000b";
export const NORA = { role: "owner", userId: "u1" };
export const OPEN = { token: "row-areas", kind: "folder", path: "areas", base: "team", grantees: [] };
export const HELD = { token: NOTE, kind: "file", path: "areas/plan.md", base: "private", grantees: [] };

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

/** A workspace object holding the team folder `areas` and the note `areas/plan.md` in it, with the control plane's first push. `planId`: the note's row id. */
export async function object(note = HELD, { planId = "row-plan" } = {}) {
  const { sql, transact } = durableSqlite();
  const store = {
    sql, transact, rows: workspaceRows(sql), access: workspaceAccess(sql), mirror: mirrorOutbox(sql), objects: texObjects(sql),
    flushMirror: async () => ({ done: true }), mirrorSoon() {},
  };
  store.rows.setHome("object");
  store.rows.put([
    { id: "row-areas", path: "areas", kind: "folder", at: 1 },
    { id: planId, noteId: NOTE, path: "areas/plan.md", kind: "file", storageKey: `notes/${NOTE}.md`, etag: "e1", at: 1 },
  ]);
  const push = async (version, { rows = [OPEN, note], pending = [], at = 1, edit = (rules) => rules, set = (access) => access, alone = false, live = [], removed = [] } = {}) => {
    const access = { version, rows, pending, accounts: false, sealsChats: false, moving: 0 };
    const rules = { member: edit(rulesOf(access, "member")), guest: edit(rulesOf(access, "guest")) };
    const response = await serveWorkspaceStore(store, new Request("https://ws.test/call", {
      method: "POST",
      headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
      body: JSON.stringify({ workspaceId: WS, rows: live, removed, at, rules, ...(alone ? {} : { access: set(access) }) }),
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
  /** The control plane has taken everything queued: said here, since the flush leaves most changes to the object (`mirrorFlush.js`). */
  const taken = async () => {
    const items = store.mirror.pending(1_000);
    store.mirror.answered(items, items.map((item) => item.seq), []);
  };
  await push(100);
  return { store, push, write, rename, seen, taken };
}
