// Shared store and helpers for the whole-folder workspace object tests
// (moveWholeFolderArchive, moveWholeFolderMerge, moveWholeFolderFold).
import assert from "node:assert/strict";
import { texObjects } from "../../src/texStore/objects.js";
import { workspaceRows } from "../../src/workspaceStore/rows.js";
import { workspaceAccess } from "../../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../../src/workspaceStore/serve.js";
import { renderAccess } from "../../src/privacy/rowAccess.js";
import { withChatSeal } from "./chatSeal.mjs";
import { durableSqlite } from "../durableSqlite.mjs";

export const WS = "ws_one";
export const TEAM = { scope: "team" };
export const TAKEN = "0190aaaa-0000-7000-8000-0000000000b3";
export const VISIBLE = "0190aaaa-0000-7000-8000-0000000000a1";


export function objectStore(baseRows = []) {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.pinWorkspace(WS);
  rows.put(baseRows);
  const access = workspaceAccess(sql);
  const mirror = mirrorOutbox(sql);
  const store = {
    sql, rows, access, mirror, transact, objects: texObjects(sql),
    flushMirror: async () => ({ done: true }),
    mirrorSoon: () => {},
  };
  return { store, mirror };
}

export const setOf = (version, rows, extra = {}) => ({ version, rows, pending: [], accounts: false, sealsChats: false, moving: 0, ...extra });
export const toAccessRow = (row) => ({ path: row.path, noteId: row.token, kind: row.kind, grantees: row.grantees, ...(row.base ? { base: row.base } : {}) });

export function rendered(rows, audience, accessVersion) {
  const { rules, overrides } = renderAccess(withChatSeal(rows.map(toAccessRow)), audience);
  return {
    accessVersion,
    folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0)),
    notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  };
}

export async function push(store, set) {
  const member = rendered(set.rows, "member", set.version);
  const guest = rendered(set.rows, "guest", set.version);
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
    body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at: 1, rules: { member, guest }, access: set }),
  });
  const response = await serveWorkspaceStore(store, request);
  assert.equal(response.status, 200);
  return response.json();
}

export function callMove(store, fields) {
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.write.move" })) },
    body: JSON.stringify({ workspaceId: WS, ...fields }),
  });
  return serveWorkspaceStore(store, request);
}

export const pathOf = (store, id) => store.rows.get([id])[0].path;