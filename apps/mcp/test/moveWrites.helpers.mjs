/** A workspace object over real SQLite for the move tests: its rows, an access set, and `ws.write.move` through its door. */
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

// Fake identifiers only.
export const WS = "ws_one";
export const FOLDER = "0190aaaa-0000-7000-8000-0000000000f0";
export const FOLDER_BOX = "0190aaaa-0000-7000-8000-0000000000f1";
export const FOLDER_SECRET = "0190aaaa-0000-7000-8000-0000000000f2";
export const FOLDER_INBOX = "0190aaaa-0000-7000-8000-0000000000f3";
export const PLAN = "0190aaaa-0000-7000-8000-00000000000a";
export const ME = "0190aaaa-0000-7000-8000-00000000000b";
export const TEAM_NOTE = "0190aaaa-0000-7000-8000-00000000000c";
export const SECRET_NOTE = "0190aaaa-0000-7000-8000-00000000000d";
export const INBOX_NOTE = "0190aaaa-0000-7000-8000-00000000000e";
export const TWIN = "0190aaaa-0000-7000-8000-00000000000g";
export const U1 = "user-u1";
export const U2 = "user-u2";

export const OWNER = { scope: "private" };
export const TEAM = { scope: "team" };

export const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

/** The object's tree rows: folders, and files with their storage keys and etags (a move of a file needs both). */
export const ROWS = [
  { id: FOLDER, path: "projects", kind: "folder", at: 1 },
  { id: FOLDER_BOX, path: "projects/box", kind: "folder", at: 1 },
  { id: FOLDER_SECRET, path: "projects/secret", kind: "folder", at: 1 },
  { id: FOLDER_INBOX, path: "inbox", kind: "folder", at: 1 },
  { id: "row-inbox-sub", path: "inbox/sub", kind: "folder", at: 1 },
  { id: "row-inbox-email", path: "inbox/email", kind: "folder", at: 1 },
  { id: "row-tex", path: "tex", kind: "folder", at: 1 },
  { id: "row-tex-routines", path: "tex/routines", kind: "folder", at: 1 },
  { id: "row-data", path: "data", kind: "folder", at: 1 },
  { id: "row-data-metrics", path: "data/metrics", kind: "folder", at: 1 },
  { id: "row-bots", path: "bots", kind: "folder", at: 1 },
  { id: "row-bot", path: "bots/speed", kind: "folder", at: 1 },
  { id: "row-launch", path: "projects/launch", kind: "folder", role: "clients", at: 1 },
  { id: "row-old", path: "notes/old", kind: "folder", at: 1 },
  { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
  { id: "row-archive-twin", path: "archive/projects", kind: "folder", archiveOf: "projects", at: 1 },
  { id: "row-plan", noteId: PLAN, path: "projects/plan.md", kind: "file", storageKey: "notes/plan.md", etag: "e-plan", at: 1 },
  { id: "row-me", noteId: ME, path: "notes/me.md", kind: "file", storageKey: "notes/me.md", etag: "e-me", at: 1 },
  { id: "row-team", noteId: TEAM_NOTE, path: "projects/team-note.md", kind: "file", storageKey: "notes/team.md", etag: "e-team", at: 1 },
  { id: "row-memo", noteId: SECRET_NOTE, path: "projects/secret/memo.md", kind: "file", storageKey: "notes/memo.md", etag: "e-memo", at: 1 },
  { id: "row-inbox-note", noteId: INBOX_NOTE, path: "inbox/x.md", kind: "file", storageKey: "notes/x.md", etag: "e-x", at: 1 },
  { id: "row-twin", noteId: TWIN, path: "resources/Brief.md", kind: "file", storageKey: "notes/brief.md", etag: "e-brief", at: 1 },
];

/** A workspace object as `ready()` builds it, over real SQLite, with its tree rows seeded and counters for flushes and soon-flushes. */
export function objectStore({ flushDone = true } = {}) {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.pinWorkspace(WS);
  rows.put(ROWS);
  const access = workspaceAccess(sql);
  const mirror = mirrorOutbox(sql);
  const counts = { flushes: 0, soon: 0 };
  const store = {
    sql,
    rows,
    access,
    mirror,
    transact,
    objects: texObjects(sql),
    flushMirror: async () => {
      counts.flushes += 1;
      return { done: flushDone };
    },
    mirrorSoon: () => {
      counts.soon += 1;
    },
  };
  return { store, mirror, counts };
}

/** An access set as the control plane pushes it (`{token, kind, path, base, grantees}` rows). */
export function setOf(version, rows) {
  return { version, rows, pending: [], accounts: false, sealsChats: false, moving: 0 };
}

/** A set row as `renderAccess` takes it (`AccessRow`). */
export function toAccessRow(row) {
  return {
    path: row.path,
    noteId: row.token,
    kind: row.kind,
    grantees: row.grantees,
    ...(row.base ? { base: row.base } : {}),
  };
}

/** The rules one audience is judged by, rendered by `renderAccess` (the gateway's port) from the rows as sent. */
export function rendered(rows, audience, accessVersion) {
  const { rules, overrides } = renderAccess(withChatSeal(rows.map(toAccessRow)), audience);
  return {
    accessVersion,
    folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort(byKey("prefix")),
    notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort(byKey("path")),
  };
}

/** A Convex push: `ws.apply` with rules and the access set, through the object's dispatch. */
export async function push(store, set) {
  const rules = { member: rendered(set.rows, "member", set.version), guest: rendered(set.rows, "guest", set.version) };
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
    body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at: 1, rules, access: set }),
  });
  const response = await serveWorkspaceStore(store, request);
  assert.equal(response.status, 200);
  return response.json();
}

/**
 * The access set the object judges by, at version 5: projects/ is team; projects/box and projects/secret are private
 * folders; PLAN is private with grants to two people; ME is private. Notes without a base inherit their folder's tier.
 */
export const SET_ROWS = [
  { token: FOLDER, kind: "folder", path: "projects", base: "team", grantees: [] },
  { token: FOLDER_BOX, kind: "folder", path: "projects/box", base: "private", grantees: [] },
  { token: FOLDER_SECRET, kind: "folder", path: "projects/secret", base: "private", grantees: [] },
  { token: FOLDER_INBOX, kind: "folder", path: "inbox", base: "team", grantees: [] },
  { token: PLAN, kind: "file", path: "projects/plan.md", base: "private", grantees: [
    { kind: "user", id: U1, role: "view" },
    { kind: "user", id: U2, role: "edit" },
  ] },
  { token: ME, kind: "file", path: "notes/me.md", base: "private", grantees: [{ kind: "user", id: U1, role: "view" }] },
];

/** An object that has taken the access set: `ready` in the workspace's own sense. */
export async function ready() {
  const object = objectStore();
  const pushed = await push(object.store, setOf(5, SET_ROWS));
  assert.equal(pushed.access.kept, true);
  // The seeding and the push queue nothing and schedule no flush; each test starts from zero.
  assert.equal(object.mirror.count(), 0);
  object.counts.flushes = 0;
  object.counts.soon = 0;
  return object;
}

/** `ws.write.move` through `serveWorkspaceStore`, as the gateway calls it. */
export function callMove(store, fields, timing = undefined) {
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.write.move" })) },
    body: JSON.stringify({ workspaceId: WS, ...fields }),
  });
  return serveWorkspaceStore(store, request, timing);
}

export const pathOf = (store, id) => store.rows.get([id])[0].path;
export const queued = (mirror) => mirror.pending(20).map((entry) => entry.change);
