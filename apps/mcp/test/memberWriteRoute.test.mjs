// A workspace member holding an edit grant saves through the app's write door (POST /files/write), judged by the
// workspace object's own rows (`ws.access.edit`). Covers a note edit grant, a folder edit grant governing a note
// without its own row, a view grant refused, a missing note refused alike, a create refused, a form block and a
// non-canonical path refused, and a revoked edit grant refused at once even while the session still carries its name.
// Fake values only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { keepRules } from "../src/workspaceStore/accessWrite.js";
import { handleNoteWrite, NOTE_WRITE_PATH } from "../src/live/noteWriteRoute.js";
import { skip, PWID, USER, SLUG, ROWS, world, withBucket, open, save, stored, TODO_KEY } from "./noteWriteWorld.mjs";

const TODO_ID = ROWS[1].noteId;
const DANIEL_ID = ROWS[2].noteId;
const DANIEL_KEY = "notes/0199a000-0000-7000-8000-000000000002.md";
const TEAM_FOLDER_ID = "0199a000-0000-7000-8000-0000000000a1";
const TEAM_NOTE_ID = "0199a000-0000-7000-8000-0000000000a2";
const TEAM_KEY = `notes/${TEAM_NOTE_ID}.md`;

const TEAM_ROWS = [
  { id: "d-teams", noteId: TEAM_FOLDER_ID, path: "teams", kind: "folder", at: 5 },
  { id: "f-team-note", noteId: TEAM_NOTE_ID, path: "teams/plan.md", kind: "file", at: 6, storageKey: TEAM_KEY, etag: "e-team" },
];

const grant = (id, role) => ({ kind: "user", id, role });
const ACCESS_ROWS = (todoRole = "edit") => [
  { token: TODO_ID, kind: "file", path: "todo.md", base: null, grantees: [grant(USER, todoRole)] },
  { token: DANIEL_ID, kind: "file", path: "areas/daniel-2.md", base: null, grantees: [grant(USER, "view")] },
  { token: TEAM_FOLDER_ID, kind: "folder", path: "teams", base: null, grantees: [grant(USER, "edit")] },
];
const ROW_NAMES = [`#${TODO_ID}`, `#${TODO_ID}!edit`, `#${DANIEL_ID}`, `#${TEAM_FOLDER_ID}`];

function setAccess(store, version, todoRole = "edit") {
  store.access.put({ version, rows: ACCESS_ROWS(todoRole), pending: [], accounts: false, sealsChats: false, moving: 0 });
  store.access.mint(version);
  keepRules({ rows: store.rows, access: store.access, now: 10 }, version);
}

/** Alice's workspace with Alice a `member`, the object's rows as the authority, and her reach row carrying the grants. */
async function memberWorld() {
  const w = await world({ rows: TEAM_ROWS, notes: { [TEAM_KEY]: "# Team plan\n" } });
  const store = w.object.store;
  store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "member", groups: [], at: 2 }]);
  await workspaceClient(w.env, PWID).access.reach.put([
    { workspaceId: PWID, slug: SLUG, kind: "shared", role: "member", groups: [], rowNames: ROW_NAMES, at: 2 },
  ]);
  setAccess(store, 2);
  return w;
}

test("a member with an edit grant on a note saves it through the app's write door", { skip }, withBucket(async () => {
  const w = await memberWorld();
  const first = await open(w, "todo.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  w.ns.ops.length = 0;
  const saved = await save(w, { path: "todo.md", text: "# Todo\n\nSaved by the member.\n", expectedEtag: first.body.etag });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.kind, "written");
  assert.equal(await stored(w, TODO_KEY), "# Todo\n\nSaved by the member.\n");
  const checked = w.ns.ops.indexOf("ws.access.edit");
  const wrote = w.ns.ops.indexOf("ws.collab.replace");
  assert.ok(checked >= 0 && wrote > checked, `the object judged the grant before the save: ${w.ns.ops.join(", ")}`);

  // An AI connection carrying the same member's grant does not reach this door.
  const second = await open(w, "todo.md");
  const ai = await save(w, { path: "todo.md", text: "# Overwritten\n", expectedEtag: second.body.etag }, w.aiToken);
  assert.equal(ai.status, 403);
  assert.equal(await stored(w, TODO_KEY), "# Todo\n\nSaved by the member.\n");
}));

test("a member without an edit grant is refused, a missing note alike, and nothing is written", { skip }, withBucket(async () => {
  const w = await memberWorld();
  const first = await open(w, "areas/daniel-2.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  w.ns.ops.length = 0;
  const viewed = await save(w, { path: "areas/daniel-2.md", text: "# Daniel\n\nChanged.\n", expectedEtag: first.body.etag });
  const missing = await save(w, { path: "areas/never-made.md", text: "# Never\n", expectedEtag: "e-x" });
  assert.equal(viewed.status, 403, JSON.stringify(viewed.body));
  assert.equal(viewed.body.code, "INSUFFICIENT_ROLE");
  assert.deepEqual([missing.status, missing.body], [viewed.status, viewed.body], "no edit grant and no note answer alike");
  assert.equal(await stored(w, DANIEL_KEY), "# Daniel\n");
  assert.ok(!w.ns.ops.some((op) => op.startsWith("ws.collab") || op === "put"), w.ns.ops.join(", "));
}));

test("a folder's edit grant governs a note inside it, and never lets a member create one", { skip }, withBucket(async () => {
  const w = await memberWorld();
  const first = await open(w, "teams/plan.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const saved = await save(w, { path: "teams/plan.md", text: "# Team plan\n\nEdited.\n", expectedEtag: first.body.etag });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(await stored(w, TEAM_KEY), "# Team plan\n\nEdited.\n");

  w.ns.ops.length = 0;
  const created = await save(w, { path: "teams/new.md", text: "# New\n" });
  assert.equal(created.status, 403, JSON.stringify(created.body));
  assert.equal(created.body.code, "INSUFFICIENT_ROLE");
  assert.ok(!w.ns.ops.some((op) => op.startsWith("ws.collab") || op === "ws.create"), w.ns.ops.join(", "));
}));

test("a member's edit is refused for a form block or a path that is not canonical", { skip }, withBucket(async () => {
  const w = await memberWorld();
  const first = await open(w, "todo.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const form = "# Todo\n\n```form\nid: rsvp\nfields:\n  - name: who\n    type: text\n```\n";
  const withForm = await save(w, { path: "todo.md", text: form, expectedEtag: first.body.etag });
  assert.equal(withForm.status, 403, JSON.stringify(withForm.body));
  const nonCanonical = await save(w, { path: "todo//.md", text: "# Todo\n\nNope.\n", expectedEtag: first.body.etag });
  assert.equal(nonCanonical.status, 403, JSON.stringify(nonCanonical.body));
  assert.equal(await stored(w, TODO_KEY), "# Todo\n\nBuy milk.\n");
}));

test("a revoked edit grant is refused at once even while the session still carries its name", { skip }, withBucket(async () => {
  const w = await memberWorld();
  const first = await open(w, "todo.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const saved = await save(w, { path: "todo.md", text: "# Todo\n\nFirst save.\n", expectedEtag: first.body.etag });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  // The object's rows drop the edit grant to view; the person object's stale names are untouched.
  setAccess(w.object.store, 3, "view");
  const revoked = await save(w, { path: "todo.md", text: "# Todo\n\nSecond save.\n", expectedEtag: saved.body.etag });
  assert.equal(revoked.status, 403, JSON.stringify(revoked.body));
  assert.equal(revoked.body.code, "INSUFFICIENT_ROLE");
  assert.equal(await stored(w, TODO_KEY), "# Todo\n\nFirst save.\n");
}));

test("a member save with no object answer fails closed before anything is read", async () => {
  const store = { objectReading: { client: {}, home: "object", behind: false }, get: async () => assert.fail("read without an answer") };
  const request = new Request("https://gateway.test/files/write", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceId: PWID, path: "todo.md", text: "# Mine\n", expectedEtag: "e" }),
  });
  const member = { actorClientId: "context_console", actorUserId: USER, workspaceId: PWID, role: "member", scope: "team", scopes: ["context:read"], grantedGroups: new Set() };
  const response = await handleNoteWrite(request, store, member);
  assert.equal(response.status, 503);
});
