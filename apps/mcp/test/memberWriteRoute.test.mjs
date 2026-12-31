// A workspace member holding an edit grant saves through the app's write door (POST /files/write), judged by the
// workspace object's own rows (`ws.access.edit`). Covers a note edit grant, a folder edit grant governing a note
// without its own row, a view grant refused, a missing note refused alike, a create refused, a form block and a
// non-canonical path refused, a revoked edit grant refused at once even while the session still carries its name,
// a sheet save and refusal, object-home hand-back shapes refused rather than handed to the control plane, and the
// object being behind or its grant call failing closed. Fake values only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { keepRules } from "../src/workspaceStore/accessWrite.js";
import { handleNoteWrite, NOTE_WRITE_PATH } from "../src/live/noteWriteRoute.js";
import { renderEncryptedNote } from "../src/encryption/format.js";
import { skip, PWID, USER, SLUG, ROWS, world, withBucket, open, save, stored, TODO_KEY } from "./noteWriteWorld.mjs";

const TODO_ID = ROWS[1].noteId;
const DANIEL_ID = ROWS[2].noteId;
const DANIEL_KEY = "notes/0199a000-0000-7000-8000-000000000002.md";
const TEAM_FOLDER_ID = "0199a000-0000-7000-8000-0000000000a1";
const TEAM_NOTE_ID = "0199a000-0000-7000-8000-0000000000a2";
const TEAM_KEY = `notes/${TEAM_NOTE_ID}.md`;
const ACTIVITY_ID = "0199a000-0000-7000-8000-0000000000a3";
const ACTIVITY_KEY = `notes/${ACTIVITY_ID}.md`;
const SHEET_ID = "0199a000-0000-7000-8000-0000000000a4";
const SHEET_KEY = `files/${SHEET_ID}.csv`;
const LOCKED_SHEET_ID = "0199a000-0000-7000-8000-0000000000a5";
const LOCKED_SHEET_KEY = `files/${LOCKED_SHEET_ID}.csv`;

/** A production sheet's bytes live in the bucket at its `files/<id>.csv` key. */
const bucketPath = (key) => `/bucket-${PWID}/${key}`;
const seedSheet = (kept, versions, key, text) => {
  const at = bucketPath(key);
  kept.set(at, new TextEncoder().encode(text));
  versions.set(at, `"seed-${key}"`);
};
const bucketSheet = (kept, key) => {
  const bytes = kept.get(bucketPath(key));
  return bytes === undefined ? null : new TextDecoder().decode(bytes);
};

const TEAM_ROWS = [
  { id: "d-teams", noteId: TEAM_FOLDER_ID, path: "teams", kind: "folder", at: 5 },
  { id: "f-team-note", noteId: TEAM_NOTE_ID, path: "teams/plan.md", kind: "file", at: 6, storageKey: TEAM_KEY, etag: "e-team" },
];

const grant = (id, role) => ({ kind: "user", id, role });
const ACCESS_ROWS = (todoRole = "edit", extra = [], teamRole = "edit") => [
  { token: TODO_ID, kind: "file", path: "todo.md", base: null, grantees: [grant(USER, todoRole)] },
  { token: DANIEL_ID, kind: "file", path: "areas/daniel-2.md", base: null, grantees: [grant(USER, "view")] },
  { token: TEAM_FOLDER_ID, kind: "folder", path: "teams", base: null, grantees: [grant(USER, teamRole)] },
  ...extra,
];
const ROW_NAMES = [`#${TODO_ID}`, `#${TODO_ID}!edit`, `#${DANIEL_ID}`, `#${TEAM_FOLDER_ID}`];

function setAccess(store, version, todoRole = "edit", extra = [], teamRole = "edit") {
  store.access.put({ version, rows: ACCESS_ROWS(todoRole, extra, teamRole), pending: [], accounts: false, sealsChats: false, moving: 0 });
  store.access.mint(version);
  keepRules({ rows: store.rows, access: store.access, now: 10 }, version);
}

/** Alice's workspace with Alice a `member`, the object's rows as the authority, and her reach row carrying the grants. */
async function memberWorld({ rows = [], notes = {}, access = [] } = {}) {
  const w = await world({ rows: [...TEAM_ROWS, ...rows], notes: { [TEAM_KEY]: "# Team plan\n", ...notes } });
  const store = w.object.store;
  store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "member", groups: [], at: 2 }]);
  await workspaceClient(w.env, PWID).access.reach.put([
    { workspaceId: PWID, slug: SLUG, kind: "shared", role: "member", groups: [], rowNames: ROW_NAMES, at: 2 },
  ]);
  setAccess(store, 2, "edit", access);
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
  assert.equal(withForm.body.code, "INSUFFICIENT_ROLE");
  const nonCanonical = await save(w, { path: "todo//.md", text: "# Todo\n\nNope.\n", expectedEtag: first.body.etag });
  assert.equal(nonCanonical.status, 403, JSON.stringify(nonCanonical.body));
  assert.equal(nonCanonical.body.code, "INSUFFICIENT_ROLE");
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

test("a member sheet save with an edit grant lands; a sheet the route would hand back is refused, not handed on", { skip }, withBucket(async (kept, versions) => {
  const locked = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  const w = await memberWorld({
    rows: [
      { id: "f-sheet", noteId: SHEET_ID, path: "teams/plan.csv", kind: "file", at: 7, storageKey: SHEET_KEY, etag: "e-sheet" },
      { id: "f-locked", noteId: LOCKED_SHEET_ID, path: "teams/locked.csv", kind: "file", at: 8, storageKey: LOCKED_SHEET_KEY, etag: "e-locked" },
    ],
  });
  seedSheet(kept, versions, SHEET_KEY, "id,step\na,One\n");
  seedSheet(kept, versions, LOCKED_SHEET_KEY, locked);
  const first = await open(w, "teams/plan.csv");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const sheetEtag = first.body.etag;
  w.ns.ops.length = 0;
  const saved = await save(w, { path: "teams/plan.csv", text: "id,step\na,Two\n", expectedEtag: sheetEtag });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.kind, "written");
  assert.equal(bucketSheet(kept, SHEET_KEY), "id,step\na,Two\n");
  const judged = w.ns.ops.indexOf("ws.access.edit");
  const held = w.ns.ops.indexOf("ws.file.memberHold");
  const released = w.ns.ops.indexOf("ws.file.memberRelease");
  assert.ok(judged >= 0 && held > judged && released > held, `the object judged the grant and held the bucket put: ${w.ns.ops.join(", ")}`);
  const stale = await save(w, { path: "teams/plan.csv", text: "id,step\na,Three\n", expectedEtag: sheetEtag });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.code, "CONFLICT");
  assert.equal(bucketSheet(kept, SHEET_KEY), "id,step\na,Two\n");

  const refused = await save(w, { path: "teams/locked.csv", text: "id\n", expectedEtag: "e-locked" });
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "INSUFFICIENT_ROLE");
  assert.equal(bucketSheet(kept, LOCKED_SHEET_KEY), locked);
}));

test("a sheet save whose edit grant is revoked after the door answered is refused at the object and writes nothing", { skip }, withBucket(async (kept, versions) => {
  const w = await memberWorld({
    rows: [{ id: "f-sheet", noteId: SHEET_ID, path: "teams/plan.csv", kind: "file", at: 7, storageKey: SHEET_KEY, etag: "e-sheet" }],
  });
  seedSheet(kept, versions, SHEET_KEY, "id,step\na,One\n");
  const first = await open(w, "teams/plan.csv");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const sheetEtag = first.body.etag;
  const realFetch = w.object.fetch;
  let revoked = false;
  let carried = null;
  w.object.fetch = async (request) => {
    const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
    if (call.op === "ws.file.memberHold") carried = JSON.parse(await request.clone().text());
    const answer = await realFetch(request);
    if (!revoked && call.op === "ws.access.edit") {
      revoked = true;
      setAccess(w.object.store, 3, "edit", [], "view");
    }
    return answer;
  };
  const lines = [];
  const realLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(" ")); };
  try {
    const saved = await save(w, { path: "teams/plan.csv", text: "id,step\na,Two\n", expectedEtag: sheetEtag });
    assert.equal(saved.status, 403, JSON.stringify(saved.body));
    assert.equal(saved.body.code, "INSUFFICIENT_ROLE");
    assert.equal(bucketSheet(kept, SHEET_KEY), "id,step\na,One\n");
    assert.ok(carried !== null, "the sheet put carried the member check to the object");
    assert.deepEqual([carried.memberEdit, carried.path], [{ userId: USER }, "teams/plan.csv"]);
    const logged = lines.map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((entry) => entry?.event === "app_save_member_refused");
    assert.equal(logged?.reason, "member_edit_refused");
  } finally {
    console.log = realLog;
    w.object.fetch = realFetch;
  }
}));

test("a sheet save with a narrowing mark opened after the door answered is retryable 503 and writes nothing", { skip }, withBucket(async (kept, versions) => {
  const w = await memberWorld({
    rows: [{ id: "f-sheet", noteId: SHEET_ID, path: "teams/plan.csv", kind: "file", at: 7, storageKey: SHEET_KEY, etag: "e-sheet" }],
  });
  seedSheet(kept, versions, SHEET_KEY, "id,step\na,One\n");
  const first = await open(w, "teams/plan.csv");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const sheetEtag = first.body.etag;
  const realFetch = w.object.fetch;
  let opened = false;
  w.object.fetch = async (request) => {
    const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
    if (!opened && call.op === "ws.file.memberHold") {
      opened = true;
      w.object.store.marks.open("narrowing-mark-1");
    }
    return await realFetch(request);
  };
  try {
    const saved = await save(w, { path: "teams/plan.csv", text: "id,step\na,Two\n", expectedEtag: sheetEtag });
    assert.equal(saved.status, 503, JSON.stringify(saved.body));
    assert.deepEqual(saved.body, { error: "unavailable" });
    assert.equal(bucketSheet(kept, SHEET_KEY), "id,step\na,One\n");
  } finally {
    w.object.fetch = realFetch;
    w.object.store.marks.close(["narrowing-mark-1"]);
  }
}));

test("a narrowing mark cannot open while a member sheet's bucket put is under its object hold", { skip }, withBucket(async (kept, versions) => {
  const w = await memberWorld({
    rows: [{ id: "f-sheet", noteId: SHEET_ID, path: "teams/plan.csv", kind: "file", at: 7, storageKey: SHEET_KEY, etag: "e-sheet" }],
  });
  seedSheet(kept, versions, SHEET_KEY, "id,step\na,One\n");
  const first = await open(w, "teams/plan.csv");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const bucketFetch = globalThis.fetch;
  let releasePut;
  const gate = new Promise((resolve) => { releasePut = resolve; });
  let putStarted;
  const started = new Promise((resolve) => { putStarted = resolve; });
  let intercepted = false;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (!intercepted && request.method === "PUT" && new URL(request.url).pathname === bucketPath(SHEET_KEY)) {
      intercepted = true;
      putStarted();
      await gate;
    }
    return await bucketFetch(input, init);
  };
  let saving;
  let opening;
  let pushing;
  try {
    saving = save(w, { path: "teams/plan.csv", text: "id,step\na,Two\n", expectedEtag: first.body.etag });
    await started;
    opening = w.object
      .fetch(new Request("https://object.test/mark", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.mark.open" })) },
        body: JSON.stringify({ workspaceId: PWID, token: "narrowing-mark-race", ttlMs: 60_000 }),
      }))
      .then(async (response) => ({ status: response.status, body: await response.json() }));
    const row = w.object.store.rows.byPath("teams/plan.csv");
    pushing = w.object
      .fetch(new Request("https://object.test/apply", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
        body: JSON.stringify({ workspaceId: PWID, rows: [], removed: [row.id], at: Date.now() + 60_000 }),
      }))
      .then(async (response) => ({ status: response.status, body: await response.json() }));
    // Both narrowing calls reach the object and wait on the live hold (not on a timer this test picked).
    const deadline = Date.now() + 1_000;
    while ((w.object.store.memberHolds?.waiters ?? 0) < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok((w.object.store.memberHolds?.waiters ?? 0) >= 2, "the narrowing mark and push waited on the live member hold");
    assert.equal(w.object.store.marks.behind(), false);
    assert.ok(w.object.store.rows.byPath("teams/plan.csv") !== null, "the narrowing push did not land while the hold was live");
    releasePut();
    const saved = await saving;
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const [mark, applied] = await Promise.all([opening, pushing]);
    assert.equal(mark.status, 200);
    assert.equal(applied.status, 200);
    assert.equal(w.object.store.marks.behind(), true);
    assert.equal(applied.body.removed, 1);
    assert.equal(bucketSheet(kept, SHEET_KEY), "id,step\na,Two\n");
  } finally {
    releasePut();
    globalThis.fetch = bucketFetch;
    await Promise.allSettled([saving, opening, pushing]);
    w.object.store.marks.close(["narrowing-mark-race"]);
  }
}));

test("a note save with a narrowing mark opened after the door answered is retryable 503 and writes nothing", { skip }, withBucket(async () => {
  const w = await memberWorld();
  const first = await open(w, "todo.md");
  const realFetch = w.object.fetch;
  let opened = false;
  w.object.fetch = async (request) => {
    const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
    if (!opened && call.op === "ws.collab.replace") {
      opened = true;
      w.object.store.marks.open("narrowing-mark-2");
    }
    return await realFetch(request);
  };
  try {
    const saved = await save(w, { path: "todo.md", text: "# Todo\n\nRaced.\n", expectedEtag: first.body.etag });
    assert.equal(saved.status, 503, JSON.stringify(saved.body));
    assert.deepEqual(saved.body, { error: "unavailable" });
    assert.equal(await stored(w, TODO_KEY), "# Todo\n\nBuy milk.\n");
  } finally {
    w.object.fetch = realFetch;
    w.object.store.marks.close(["narrowing-mark-2"]);
  }
}));

test("an object-held sheet row takes the object's same-call conditional put, and a row moved before it is retryable 503", { skip }, withBucket(async () => {
  const OBJECT_SHEET_ID = "0199a000-0000-7000-8000-0000000000a6";
  const OBJECT_SHEET_KEY = `notes/${OBJECT_SHEET_ID}.md`;
  const w = await memberWorld({
    rows: [{ id: "f-object-sheet", noteId: OBJECT_SHEET_ID, path: "teams/object.csv", kind: "file", at: 7, storageKey: OBJECT_SHEET_KEY, etag: "e-object-sheet" }],
    notes: { [OBJECT_SHEET_KEY]: "id,step\na,One\n" },
  });
  const first = await open(w, "teams/object.csv");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  w.ns.ops.length = 0;
  const saved = await save(w, { path: "teams/object.csv", text: "id,step\na,Two\n", expectedEtag: first.body.etag });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(await stored(w, OBJECT_SHEET_KEY), "id,step\na,Two\n");
  assert.ok(w.ns.ops.includes("ws.file.memberPut"), w.ns.ops.join(", "));
  const realFetch = w.object.fetch;
  w.object.fetch = async (request) => {
    const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
    if (call.op === "ws.file.memberPut") {
      const row = w.object.store.rows.byPath("teams/object.csv");
      w.object.store.rows.remove([row.id], row.at + 1);
    }
    return await realFetch(request);
  };
  try {
    const moved = await save(w, { path: "teams/object.csv", text: "id,step\na,Three\n", expectedEtag: saved.body.etag });
    assert.equal(moved.status, 503, JSON.stringify(moved.body));
    assert.deepEqual(moved.body, { error: "unavailable" });
    assert.equal(await stored(w, OBJECT_SHEET_KEY), "id,step\na,Two\n");
  } finally {
    w.object.fetch = realFetch;
  }
}));

test("an object-held sheet save whose grant is revoked after the door answered is refused at ws.file.memberPut", { skip }, withBucket(async () => {
  const OBJECT_SHEET_ID = "0199a000-0000-7000-8000-0000000000a7";
  const OBJECT_SHEET_KEY = `notes/${OBJECT_SHEET_ID}.md`;
  const w = await memberWorld({
    rows: [{ id: "f-object-race", noteId: OBJECT_SHEET_ID, path: "teams/object-race.csv", kind: "file", at: 7, storageKey: OBJECT_SHEET_KEY, etag: "e-object-race" }],
    notes: { [OBJECT_SHEET_KEY]: "id,step\na,One\n" },
  });
  const first = await open(w, "teams/object-race.csv");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const realFetch = w.object.fetch;
  let revoked = false;
  w.object.fetch = async (request) => {
    const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
    const answer = await realFetch(request);
    if (!revoked && call.op === "ws.access.edit") {
      revoked = true;
      setAccess(w.object.store, 3, "edit", [], "view");
    }
    return answer;
  };
  try {
    const saved = await save(w, { path: "teams/object-race.csv", text: "id,step\na,Two\n", expectedEtag: first.body.etag });
    assert.equal(saved.status, 403, JSON.stringify(saved.body));
    assert.equal(saved.body.code, "INSUFFICIENT_ROLE");
    assert.equal(await stored(w, OBJECT_SHEET_KEY), "id,step\na,One\n");
  } finally {
    w.object.fetch = realFetch;
  }
}));

test("a member's sheet refusal logs its reason string, not the request store", { skip }, withBucket(async (kept, versions) => {
  const locked = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  const w = await memberWorld({
    rows: [{ id: "f-locked", noteId: LOCKED_SHEET_ID, path: "teams/locked.csv", kind: "file", at: 8, storageKey: LOCKED_SHEET_KEY, etag: "e-locked" }],
  });
  seedSheet(kept, versions, LOCKED_SHEET_KEY, locked);
  const lines = [];
  const realLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(" ")); };
  try {
    const refused = await save(w, { path: "teams/locked.csv", text: "id\n", expectedEtag: "e-locked" });
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
  } finally {
    console.log = realLog;
  }
  const events = lines.map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter((entry) => entry !== null);
  const logged = events.find((entry) => entry.event === "app_save_member_refused");
  assert.ok(logged !== undefined, lines.join("\n"));
  assert.equal(logged.reason, "encrypted");
  assert.equal(typeof logged.reason, "string");
}));

test("a member onlyCurrent save lands with the object re-check, and a revocation after the door is refused", { skip }, withBucket(async () => {
  const doc = (status) => `---\nstatus: ${status}\n---\n# Keep me`;
  const w = await memberWorld({ notes: { [TODO_KEY]: doc("planned") } });
  const first = await open(w, "todo.md");
  const saved = await save(w, { path: "todo.md", text: doc("active"), expectedEtag: first.body.etag, onlyCurrent: true, expectedNoteId: TODO_ID });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(await stored(w, TODO_KEY), doc("active"));
  const realFetch = w.object.fetch;
  let revoked = false;
  w.object.fetch = async (request) => {
    const answer = await realFetch(request);
    const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
    if (!revoked && call.op === "ws.access.edit") {
      revoked = true;
      setAccess(w.object.store, 4, "view");
    }
    return answer;
  };
  try {
    const second = await save(w, { path: "todo.md", text: doc("done"), expectedEtag: saved.body.etag, onlyCurrent: true, expectedNoteId: TODO_ID });
    assert.equal(second.status, 403, JSON.stringify(second.body));
    assert.equal(second.body.code, "INSUFFICIENT_ROLE");
    assert.equal(await stored(w, TODO_KEY), doc("active"));
  } finally {
    w.object.fetch = realFetch;
  }
}));

test("a member save the object does not serve is retryable 503 unavailable, for whole-note and onlyCurrent alike", { skip }, withBucket(async () => {
  const doc = (status) => `---\nstatus: ${status}\n---\n# Keep me`;
  const w = await memberWorld({ notes: { [TODO_KEY]: doc("planned") } });
  const first = await open(w, "todo.md");
  const realFetch = w.object.fetch;
  w.object.fetch = async (request) => {
    const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
    if (call.op === "ws.collab.replace") return Response.json({ served: false, reason: "row_moved" });
    return await realFetch(request);
  };
  try {
    const whole = await save(w, { path: "todo.md", text: doc("cancelled"), expectedEtag: first.body.etag });
    assert.equal(whole.status, 503, JSON.stringify(whole.body));
    assert.deepEqual(whole.body, { error: "unavailable" });
    const selected = await save(w, { path: "todo.md", text: doc("active"), expectedEtag: first.body.etag, onlyCurrent: true, expectedNoteId: TODO_ID });
    assert.equal(selected.status, 503, JSON.stringify(selected.body));
    assert.deepEqual(selected.body, { error: "unavailable" });
    assert.equal(await stored(w, TODO_KEY), doc("planned"));
  } finally {
    w.object.fetch = realFetch;
  }
}));

test("an object-home member save the route cannot serve is refused INSUFFICIENT_ROLE, never 409 not_object", { skip }, withBucket(async () => {
  const w = await memberWorld({
    rows: [
      { id: "f-activity", noteId: ACTIVITY_ID, path: "activity.md", kind: "file", at: 9, storageKey: ACTIVITY_KEY, etag: "e-activity" },
    ],
    notes: { [ACTIVITY_KEY]: "# Activity\n" },
    access: [{ token: ACTIVITY_ID, kind: "file", path: "activity.md", base: null, grantees: [grant(USER, "edit")] }],
  });
  w.ns.ops.length = 0;
  // `activity.md` is generated whole, not collaborative Markdown: an editor's save is handed back, a member's is final.
  const activity = await save(w, { path: "activity.md", text: "# Activity\n", expectedEtag: "e-activity" });
  assert.equal(activity.status, 403, JSON.stringify(activity.body));
  assert.equal(activity.body.code, "INSUFFICIENT_ROLE");
  assert.equal(activity.body.error, "forbidden");
  assert.equal(await stored(w, ACTIVITY_KEY), "# Activity\n");
  assert.ok(!w.ns.ops.some((op) => op.startsWith("ws.collab") || op === "put"), w.ns.ops.join(", "));
}));

test("a member save is refused when the object is behind or its grant call fails", async () => {
  const request = () => new Request("https://gateway.test/files/write", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceId: PWID, path: "todo.md", text: "# Mine\n", expectedEtag: "e" }),
  });
  const member = { actorClientId: "context_console", actorUserId: USER, workspaceId: PWID, role: "member", scope: "team", scopes: ["context:read"], grantedGroups: new Set() };
  const call = async (reading) => await handleNoteWrite(request(), { objectReading: reading, get: async () => assert.fail("read without an answer") }, member);
  const behind = await call({ client: { grants: { memberEdit: async () => assert.fail("asked while behind") } }, home: "object", behind: true });
  assert.equal(behind.status, 503);
  let asked = 0;
  const failing = await call({ client: { grants: { memberEdit: async () => { asked += 1; throw new Error("object down"); } } }, home: "object", behind: false });
  assert.equal(failing.status, 503);
  assert.equal(asked, 1);
  // "Cannot tell yet" is retryable 503 unavailable, never the terminal 403 the app would park.
  const unsure = await call({ client: { grants: { memberEdit: async () => ({ edit: false, unavailable: true }) } }, home: "object", behind: false });
  assert.equal(unsure.status, 503);
  assert.deepEqual(await unsure.json(), { error: "unavailable" });
  // A judged no grant is the terminal 403 INSUFFICIENT_ROLE.
  const denied = await call({ client: { grants: { memberEdit: async () => ({ edit: false }) } }, home: "object", behind: false });
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "forbidden", code: "INSUFFICIENT_ROLE", message: 'This action requires the "editor" role or higher.' });
});

test("a grant revoked after the door answered is refused at the object flush", { skip }, withBucket(async () => {
  const w = await memberWorld();
  const first = await open(w, "todo.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const realFetch = w.object.fetch;
  let revoked = false;
  w.object.fetch = async (request) => {
    const answer = await realFetch(request);
    const op = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op;
    if (!revoked && op === "ws.access.edit") {
      revoked = true;
      setAccess(w.object.store, 3, "view");
    }
    return answer;
  };
  try {
    const saved = await save(w, { path: "todo.md", text: "# Todo\n\nRaced.\n", expectedEtag: first.body.etag });
    assert.equal(saved.status, 403, JSON.stringify(saved.body));
    assert.equal(saved.body.code, "INSUFFICIENT_ROLE");
    assert.equal(await stored(w, TODO_KEY), "# Todo\n\nBuy milk.\n");
  } finally {
    w.object.fetch = realFetch;
  }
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
