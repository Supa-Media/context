// App whole-note saves must preserve files.writeNote semantics or defer to the control plane.
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. The workspace check dropped from `handleNoteWrite` → "a save named for another workspace…" fails.
//  2. `replaceLiveText` swapped for `replaceNoteText` with `onlyCurrent: true` (write_note's merge) → "an offline edit
//     typed against an older version is merged…" fails with a conflict.
//  3. The client check dropped → "only the app's own client saves here" fails.
//  4. `canSee` dropped → "a note held back is answered as a missing one…" fails (the member's save lands).
//  5. `tier: inherited` replaced by `tier: "private"` → "a new note takes its folder's access…" fails.
//  6. A flag check put back in `handleNoteWrite` → "a save over a note…" fails (the session holds no flags).
//  7. In `sheetWrite.js`, each taken out alone fails a sheet case: the locked, size, memo, twin, etag and team reader's
//     folder checks, `etagMatches`, `recordChange`, and the hand-over to the object. Three are held by a second guard
//     below them, so taking one out fails nothing: `absent` (a new file has a key of its own), the group folder check
//     (the team reader's comes next) and the tier (the object judges it again).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNoteQuery } from "./checkNoteQuery.mjs";
import worker from "../src/index.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { splitWorkspacePath } from "../src/workspacePath.js";
import { NOTE_READ_PATH } from "../src/live/noteReadRoute.js";
import { CONFLICT_MESSAGES, handleNoteWrite, NOTE_WRITE_PATH } from "../src/live/noteWriteRoute.js";
import { writeSheet } from "../src/live/sheetWrite.js";
import { SCOPE_WRITE } from "../src/session.js";
import { renderEncryptedNote } from "../src/encryption/format.js";
import { createWorkerCtx } from "./workerCtx.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

/** Workspace objects by name, each answering as the real object's `serveWorkspaceStore` does, writes included. */
function namespace() {
  const objects = new Map();
  const ops = [];
  return {
    ops,
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const store = {
          sql,
          objects: texObjects(sql),
          rows: workspaceRows(sql),
          person: personRows(sql),
          members: workspaceMembers(sql),
          binding: bindingRows(sql),
          marks: workspaceMarks(sql),
          mirror: mirrorOutbox(sql),
          transact: (fn) => fn(),
          flushMirror: async () => ({ done: true }),
          mirrorSoon: async () => {},
        };
        objects.set(id.name, {
          store,
          fetch: (request) => {
            ops.push(JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op);
            return serveWorkspaceStore(store, request);
          },
        });
      }
      return objects.get(id.name);
    },
  };
}

const SECRET = "gateway-secret-for-tests-only-0123456789";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "meetings", visibility: "team" }, { prefix: "areas", visibility: "team" }, { prefix: "projects", visibility: "team" }, { prefix: "organization", visibility: "team" }, { prefix: "leads", visibility: "@leads" }], notes: [{ path: "todo.md", visibility: "team" }, { path: "areas/secret.md", visibility: "private" }, { path: "left.csv", visibility: "team" }] };
const PWID = "pAlice";
const USER = "uAlice";
const SLUG = "alice";

function answerFor(workspaceId, notesHome = "object") {
  return {
    binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-fileops.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome, notesBackfilledAt: 1, status: "active" },
    searchIndex: null,
    meaningIndex: null,
    encryptionKey: null,
    rotation: null,
    noteCap: null,
    managedEncryption: null,
    privacy: RULES,
    idLayout: "keys",
    features: {},
    keyed: true,
  };
}

const ROWS = [
  { id: "d-areas", path: "areas", kind: "folder", at: 1 },
  { id: "f-todo", path: "todo.md", kind: "file", at: 2, storageKey: "notes/0199a000-0000-7000-8000-000000000001.md", noteId: "0199a000-0000-7000-8000-000000000001", etag: "e-todo" },
  { id: "f-daniel", path: "areas/daniel-2.md", kind: "file", at: 3, storageKey: "notes/0199a000-0000-7000-8000-000000000002.md", noteId: "0199a000-0000-7000-8000-000000000002", etag: "e-daniel" },
  { id: "f-secret", path: "areas/secret.md", kind: "file", at: 4, storageKey: "notes/0199a000-0000-7000-8000-000000000003.md", noteId: "0199a000-0000-7000-8000-000000000003", etag: "e-secret" },
];

/** Alice's personal workspace on its object: her session, her access, a sealed binding and her notes, all there. */
async function world({ clientName = "Claude", aiGrant = "gClaude", notesHome = "object", flags = [], rows = [], notes = {}, scopes = ["context:read", "context:write"] } = {}) {
  const ns = namespace();
  const env = {
    WORKSPACE_STORE: ns,
    GATEWAY_SECRET: SECRET,
    CONTROL_PLANE_URL: "https://control.invalid",
    CONTROL_PLANE_SECRET: "x".repeat(40),
  };
  const token = objectToken("access", PWID, "a".repeat(43));
  const aiToken = objectToken("access", PWID, "b".repeat(43));
  const access = workspaceClient(env, PWID).access;
  await access.pin(USER);
  await access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "owner", groups: [], at: 1 }]);
  await access.connections.put([
    { grantId: "gAlice", clientId: "context_console", clientName: "Context", workspaceId: PWID, scopes, tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
    { grantId: aiGrant, clientId: "claude", clientName, workspaceId: PWID, scopes, tokenHash: await sha256Hex(aiToken), refreshHash: await sha256Hex(`${aiToken}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
  ]);
  await access.setHome(ACCESS_HOMES.OBJECT);
  await access.flags.put({ flags, at: 1 });
  const client = workspaceClient(env, PWID);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${PWID}`));
  object.store.rows.pinWorkspace(PWID);
  object.store.rows.put([...ROWS, ...rows]);
  object.store.rows.putRules(RULES);
  object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "owner", groups: [], at: 1 }]);
  object.store.members.setHome("object");
  await object.store.objects.put("notes/0199a000-0000-7000-8000-000000000001.md", "# Todo\n\nBuy milk.\n");
  await object.store.objects.put("notes/0199a000-0000-7000-8000-000000000002.md", "# Daniel\n");
  await object.store.objects.put("notes/0199a000-0000-7000-8000-000000000003.md", "# Secret\n\nNot for members.\n");
  for (const [key, text] of Object.entries(notes)) await object.store.objects.put(key, text);
  object.store.rows.markBackfilled(1);
  object.store.binding.put({ sealed: await sealBinding(answerFor(PWID, notesHome), { secret: SECRET, workspaceId: PWID }), at: Date.now(), epoch: object.store.binding.get().epoch });
  return { ns, env, token, aiToken, object };
}

/**
 * The workspace's bucket, as far as these cases reach it: the backup copies and the activity log written behind a
 * save. An in-memory S3 that keeps what is put, so a save's bookkeeping runs as it does in production.
 */
function withBucket(run) {
  return async () => {
    const real = globalThis.fetch;
    const kept = new Map();
    // Each file's own version, new at every put, and a put held to the version it names, as the real store does.
    const versions = new Map();
    let puts = 0;
    globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.hostname === "control.invalid") throw new Error("no control plane in this fixture");
      if (!url.hostname.endsWith("example-fileops.test")) return await real(input, init);
      const key = url.pathname;
      if (request.method === "PUT") {
        const match = request.headers.get("if-match");
        if ((match !== null && match !== versions.get(key)) || (request.headers.get("if-none-match") === "*" && kept.has(key))) {
          return new Response("<Error><Code>PreconditionFailed</Code></Error>", { status: 412 });
        }
        kept.set(key, new Uint8Array(await request.arrayBuffer()));
        versions.set(key, `"v${(puts += 1)}"`);
        return new Response(null, { status: 200, headers: { etag: versions.get(key) } });
      }
      if (request.method === "DELETE") {
        kept.delete(key);
        return new Response(null, { status: 204 });
      }
      // A listing (ListObjectsV2), for the records kept beside the notes (`.context/`), path-style: `/<bucket>/<key>`.
      if (request.method === "GET" && url.searchParams.get("list-type") === "2") {
        const bucketRoot = `/${key.split("/")[1]}/`;
        const prefix = url.searchParams.get("prefix") ?? "";
        const listed = [...kept.keys()].filter((each) => each.startsWith(bucketRoot + prefix)).map((each) => `<Contents><Key>${each.slice(bucketRoot.length)}</Key><Size>${kept.get(each).byteLength}</Size><ETag>"1"</ETag></Contents>`);
        return new Response(`<ListBucketResult>${listed.join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`, { status: 200 });
      }
      if (!kept.has(key)) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      return new Response(request.method === "HEAD" ? null : kept.get(key), { status: 200, headers: { etag: versions.get(key), "content-length": String(kept.get(key).byteLength) } });
    };
    try {
      await run(kept, versions);
    } finally {
      globalThis.fetch = real;
    }
  };
}

const send = (w, address, body, token = w.token) =>
  worker.fetch(
    new Request(`https://gateway.test${address}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    w.env,
    createWorkerCtx(),
  );

const answer = async (response) => ({ status: response.status, body: await response.json() });
const open = async (w, path) => answer(await send(w, `/@${SLUG}${NOTE_READ_PATH}`, { path }));
const save = async (w, fields, token) => answer(await send(w, `/@${SLUG}${NOTE_WRITE_PATH}`, { workspaceId: PWID, ...fields }, token));
const stored = async (w, key) => {
  const row = await w.object.store.objects.get(key);
  return row?.body === undefined ? null : typeof row.body === "string" ? row.body : new TextDecoder().decode(row.body);
};
const TODO_KEY = "notes/0199a000-0000-7000-8000-000000000001.md";
const SECRET_KEY = "notes/0199a000-0000-7000-8000-000000000003.md";
const NOT_SERVED = { status: 409, body: { error: "not_object" } };

test("the save's address is never read as a workspace name", () => {
  assert.deepEqual(splitWorkspacePath(NOTE_WRITE_PATH), { slug: null, path: NOTE_WRITE_PATH });
});

test("a save over a note, from the version the app read, lands in the object and the next open reads it", { skip }, withBucket(async () => {
  const w = await world();
  const first = await open(w, "todo.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  w.ns.ops.length = 0;
  const saved = await save(w, { path: "todo.md", text: "# Todo\n\nBuy oat milk.\n", expectedEtag: first.body.etag });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(Object.keys(saved.body).sort(), ["bytes", "conflictCheck", "etag", "forms", "kind", "path"]);
  assert.deepEqual([saved.body.kind, saved.body.path, saved.body.conflictCheck], ["written", "todo.md", "conditional"]);
  assert.ok(w.ns.ops.includes("ws.collab.replace"), `the object did not merge it: ${w.ns.ops.join(", ")}`);
  const again = await open(w, "todo.md");
  assert.equal(again.body.text, "# Todo\n\nBuy oat milk.\n");
  assert.equal(again.body.etag, saved.body.etag);
}));

test("an offline edit typed against an older version is merged, as the control plane's save merged it", { skip }, withBucket(async () => {
  const w = await world();
  await w.object.store.objects.put(TODO_KEY, "# Todo\n\nBuy milk.\n\nCall the bank.\n");
  const first = await open(w, "todo.md");
  // Saved from another device meanwhile.
  const there = await save(w, { path: "todo.md", text: "# Todo\n\nBuy oat milk.\n\nCall the bank.\n", expectedEtag: first.body.etag });
  assert.equal(there.status, 200, JSON.stringify(there.body));
  // The outbox drains an edit typed on the train against the first version.
  const queued = await save(w, { path: "todo.md", text: "# Todo\n\nBuy milk.\n\nCall the bank today.\n", expectedEtag: first.body.etag });
  assert.equal(queued.status, 200, JSON.stringify(queued.body));
  assert.equal((await open(w, "todo.md")).body.text, "# Todo\n\nBuy oat milk.\n\nCall the bank today.\n");
}));

test("the outbox's conflicts are the control plane's: an existing note with no version, and a version for a gone one", { skip }, withBucket(async () => {
  const w = await world();
  const exists = await save(w, { path: "todo.md", text: "# Mine\n" });
  assert.equal(exists.status, 409);
  assert.deepEqual([exists.body.code, exists.body.message], ["CONFLICT", CONFLICT_MESSAGES.exists]);
  assert.equal(typeof exists.body.currentEtag, "string", "the current version, so Keep mine can send against it");
  assert.equal(await stored(w, TODO_KEY), "# Todo\n\nBuy milk.\n", "nothing was written");

  const gone = await save(w, { path: "areas/was-here.md", text: "# Was\n", expectedEtag: "e-old" });
  assert.equal(gone.status, 409);
  assert.deepEqual(gone.body, { error: "conflict", code: "CONFLICT", message: CONFLICT_MESSAGES.gone }, "no current version: it was deleted");
}));

test("a new note takes its folder's access, with no rule pinned on it, and a second create is a conflict", { skip }, withBucket(async () => {
  const w = await world();
  const made = await save(w, { path: "areas/plan.md", text: "# Plan\n" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const opened = await open(w, "areas/plan.md");
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.deepEqual([opened.body.text, opened.body.visibility, opened.body.exception], ["# Plan\n", "team", false]);

  const twice = await save(w, { path: "areas/plan.md", text: "# Other\n" });
  assert.equal(twice.status, 409);
  assert.equal(twice.body.message, CONFLICT_MESSAGES.exists);
  assert.equal((await open(w, "areas/plan.md")).body.text, "# Plan\n");
}));

test("a save named for another workspace is refused before anything is read", { skip }, withBucket(async () => {
  const w = await world();
  w.ns.ops.length = 0;
  const elsewhere = await answer(await send(w, `/@${SLUG}${NOTE_WRITE_PATH}`, { workspaceId: "pBob", path: "todo.md", text: "# Bob's\n" }));
  assert.deepEqual(elsewhere, { status: 409, body: { error: "wrong_workspace" } });
  assert.equal(await stored(w, TODO_KEY), "# Todo\n\nBuy milk.\n");
  assert.ok(!w.ns.ops.some((op) => op.startsWith("ws.collab") || op === "put"), w.ns.ops.join(", "));
}));

test("only the app's own client saves here; an AI client saves with write_note", { skip }, withBucket(async () => {
  const w = await world();
  const first = await open(w, "todo.md");
  const ai = await save(w, { path: "todo.md", text: "# Mine\n", expectedEtag: first.body.etag }, w.aiToken);
  assert.equal(ai.status, 403);
  assert.equal(await stored(w, TODO_KEY), "# Todo\n\nBuy milk.\n");
}));

/** The handler alone, over a store whose object home is `home`; the session is the app's. */
const APP = { scope: "private", scopes: ["context:read", "context:write"], grantedGroups: new Set(), workspaceId: PWID, actorClientId: "context_console", flags: [] };
const saveRequest = (body) => new Request("https://gateway.test/files/write", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("a workspace whose notes are not in its object yet is handed to the control plane, its object never asked", async () => {
  for (const home of ["bucket", "dual"]) {
    let asked = false;
    const store = { objectReading: { client: {}, home, behind: false }, get: async () => { asked = true; return null; }, put: async () => { asked = true; return null; } };
    const response = await handleNoteWrite(saveRequest({ workspaceId: PWID, path: "areas/plan.md", text: "# Plan\n" }), store, APP);
    assert.deepEqual([response.status, await response.json()], [409, { error: "not_object" }], home);
    assert.equal(asked, false, home);
  }
  // Behind its own wait, too: an older answer is never served.
  const behind = { objectReading: { client: {}, home: "object", behind: true }, get: async () => assert.fail("read while behind") };
  assert.equal((await handleNoteWrite(saveRequest({ workspaceId: PWID, path: "areas/plan.md", text: "# Plan\n" }), behind, APP)).status, 409);
});

test("a session without write access is refused before anything is read", async () => {
  const store = { objectReading: { client: {}, home: "object", behind: false }, get: async () => assert.fail("read without write") };
  const response = await handleNoteWrite(saveRequest({ workspaceId: PWID, path: "areas/plan.md", text: "# Plan\n" }), store, { ...APP, scopes: ["context:read"] });
  assert.equal(response.status, 403);
});

test("a note held back is answered as a missing one, and never written", { skip }, withBucket(async () => {
  const w = await world();
  // A member who may write, not the owner: the private note and the private top level are held back from them.
  w.object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "editor", groups: [], at: 1 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "shared", role: "editor", groups: [], at: 1 }]);
  w.ns.ops.length = 0;
  const hidden = await save(w, { path: "areas/secret.md", text: "# Mine\n", expectedEtag: "e-secret" });
  const missing = await save(w, { path: "areas/nobody.md", text: "# Mine\n", expectedEtag: "e-secret" });
  const privateFolder = await save(w, { path: "private-thing.md", text: "# Mine\n" });
  assert.deepEqual(hidden, NOT_SERVED);
  assert.deepEqual(missing.status === 409 && missing.body.error === "conflict", true, "a visible missing note is the control plane's gone conflict");
  assert.deepEqual(privateFolder, NOT_SERVED, "a team reader creates only where the folder is open to them");
  const sheet = { path: "private-plan.csv", text: "id\n" };
  assert.deepEqual([await save(w, sheet), await save(w, { ...sheet, expectedEtag: "e" })], [NOT_SERVED, NOT_SERVED], "a sheet is held back the same way");
  assert.deepEqual(await save(w, { path: "left.csv", text: "id\n" }), NOT_SERVED, "an exception left by a trashed sheet opens no private folder");
  w.object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "editor", groups: ["leads"], at: 2 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "shared", role: "editor", groups: ["leads"], at: 2 }]);
  assert.deepEqual(await save(w, { path: "leads/plan.csv", text: "id\n" }), NOT_SERVED, "a group's folder is the control plane's");
  assert.equal(await stored(w, SECRET_KEY), "# Secret\n\nNot for members.\n");
  assert.ok(!w.ns.ops.some((op) => op.startsWith("ws.collab") || op === "put"), w.ns.ops.join(", "));
}));

test("what this route does not settle goes to the control plane: an envelope, a form, a picture, Tex's folder", { skip }, withBucket(async () => {
  const w = await world();
  const envelope = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  for (const fields of [
    { path: "areas/locked.md", text: envelope },
    { path: "areas/form.md", text: "# Form\n\n```form\nid: rsvp\nfields:\n  - name: who\n    type: text\n```\n" },
    { path: "areas/photo.png", text: "x" },
    { path: "tex/notes.md", text: "# Mine\n" },
  ]) {
    assert.deepEqual(await save(w, fields), NOT_SERVED, fields.path);
  }
  const extra = await answer(await send(w, `/@${SLUG}${NOTE_WRITE_PATH}`, { workspaceId: PWID, path: "todo.md", text: "x", force: true }));
  assert.equal(extra.status, 400, "nothing rides along, and there is no force");
  const plumbing = await save(w, { path: ".context/collaboration/v1/heads/x.md", text: "x" });
  assert.equal(plumbing.status, 400);
}));

const sheetIn = (kept) => [...kept].filter(([key]) => key.endsWith(".csv")).map(([, bytes]) => new TextDecoder().decode(bytes));

// The control plane's rules for a sheet, kept (`live/sheetWrite.js`): never merged, never checked, never cut.
test("a sheet the app saves lands through the gateway, over the version it was typed against and no other", { skip }, withBucket(async (kept) => {
  const w = await world();
  const path = "areas/plan.csv";
  const made = await save(w, { path, text: "id,step\na,One\n" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.kind, "written");
  assert.equal(made.body.path, path);
  const again = await save(w, { path, text: "id\n" });
  assert.deepEqual([again.status, again.body.code, again.body.currentEtag, again.body.message], [409, "CONFLICT", made.body.etag, CONFLICT_MESSAGES.exists]);
  // A ragged row and a value of another kind are kept: nothing here judges a sheet no app declares.
  const ragged = "id,step,due:date\na,One,someday\nb\nc,Two,2026-01-02,extra\n";
  const next = await save(w, { path, text: ragged, expectedEtag: made.body.etag });
  assert.equal(next.status, 200, JSON.stringify(next.body));
  assert.equal(next.body.bytes, ragged.length);
  assert.deepEqual(sheetIn(kept), [ragged]);
  const stale = await save(w, { path, text: "id,step\na,Late\n", expectedEtag: made.body.etag });
  assert.deepEqual([stale.status, stale.body.code, stale.body.currentEtag, stale.body.message], [409, "CONFLICT", next.body.etag, CONFLICT_MESSAGES.changed]);
  assert.deepEqual(sheetIn(kept), [ragged], "a stale save changes nothing");
  const gone = await save(w, { path: "areas/none.csv", text: "id\n", expectedEtag: made.body.etag });
  assert.deepEqual([gone.status, gone.body.message, "currentEtag" in gone.body], [409, CONFLICT_MESSAGES.gone, false]);
}));

test("a sheet's save is handed to the workspace object, as an agent's is", { skip }, withBucket(async () => {
  const w = await world();
  w.env.CONTEXT_FORMS_WAKE = "on";
  assert.equal((await save(w, { path: "areas/plan.csv", text: "id\na\n" })).status, 200);
  assert.equal(w.ns.ops.filter((op) => op === "ws.form.saved").length, 1);
  assert.equal((await save(w, { path: "areas/plan.csv", text: "id\nb\n", expectedEtag: "stale" })).status, 409);
  assert.equal(w.ns.ops.filter((op) => op === "ws.form.saved").length, 1, "a refused save hands nothing over");
}));

test("a sheet this route does not settle goes to the control plane: locked, too big, twinned, a cell save, a link's press", { skip }, withBucket(async () => {
  const w = await world();
  await save(w, { path: "areas/mine.csv", text: "id\n" });
  const envelope = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  for (const fields of [
    { path: "areas/locked.csv", text: envelope },
    { path: "areas/big.csv", text: "x".repeat(2_000_001) },
    { path: "areas/Mine.csv", text: "id\n" },
    { path: "areas/cell.csv", text: "id\n", expectedEtag: "e", onlyCurrent: true, expectedNoteId: "n" },
    { path: "areas/link.csv", text: "id\n", pressedAt: Date.now() },
    { path: "tex/mine.csv", text: "id\n" },
    { path: "areas/memo.csv", text: "---\nread_only: true\n---\nid\n" },
  ]) assert.deepEqual(await save(w, fields), NOT_SERVED, fields.path);
}));

test("a locked sheet stays locked, and a sheet changed between the look and the save is not written over", { skip }, withBucket(async (kept, versions) => {
  const w = await world();
  const path = "areas/plan.csv";
  const made = await save(w, { path, text: "id\na\n" });
  const key = [...kept.keys()].find((each) => each.endsWith(".csv"));
  const plain = kept.get(key);
  const locked = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  kept.set(key, new TextEncoder().encode(locked));
  assert.deepEqual(await save(w, { path, text: "id\nb\n", expectedEtag: made.body.etag }), NOT_SERVED);
  assert.deepEqual(sheetIn(kept), [locked]);
  kept.set(key, plain);
  // Somebody else's save lands after this one looked and before it puts.
  const other = "id\nsomebody\n";
  const raced = async (fields) => {
    const real = globalThis.fetch;
    let landed = false;
    globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const at = new URL(request.url).pathname;
      if (!landed && request.method === "PUT" && at.endsWith(".csv")) {
        landed = true;
        kept.set(at, new TextEncoder().encode(other));
        versions.set(at, '"theirs"');
      }
      return await real(request);
    };
    try {
      return await save(w, fields);
    } finally {
      globalThis.fetch = real;
    }
  };
  const late = await raced({ path, text: "id\nmine\n", expectedEtag: made.body.etag });
  assert.deepEqual([late.status, late.body.code], [409, "CONFLICT"]);
  const twice = await raced({ path: "areas/new.csv", text: "id\nmine\n" });
  assert.deepEqual([twice.status, twice.body.code], [409, "CONFLICT"]);
  assert.deepEqual(sheetIn(kept), [other, other]);
}));

test("a sheet whose text is in Tex's own store is handed back, whatever folder its row says", async () => {
  const said = (name) => (...words) => [name, ...words];
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    get: async () => ({ key: "tex/person:u1/files/0199a000-0000-7000-8000-000000000009.csv", etag: "e1", text: async () => "id\n" }),
    put: () => assert.fail("nothing is put"),
  };
  const answers = { conflict: said("conflict"), written: said("written"), notServed: (_store, why) => ["notServed", why] };
  assert.deepEqual(await writeSheet(store, { scope: "private" }, [], new Map(), { path: "areas/plan.csv", text: "id\na\n", expectedEtag: "e1" }, answers), ["notServed", "tex"]);
});

test("a sheet's save is recorded like a note's", { skip }, withBucket(async (kept) => {
  const w = await world();
  await save(w, { path: "areas/plan.csv", text: "id\n" });
  const audited = [...kept].filter(([key]) => key.includes("/.context/audit/")).map(([, bytes]) => new TextDecoder().decode(bytes));
  assert.ok(audited.some((entry) => entry.includes("create_note") && entry.includes("areas/plan.csv")), String(audited.length));
}));

// A read-only mail note, a memo (`mail/memo.js`; Dev, 2026-11-30): the app's save is held to the rule the MCP tools are.
test("a line saved into a memo by anyone but its area's owner or delegate is refused, naming who can post", { skip }, withBucket(async () => {
  const w = await world();
  const ABOUT_KEY = "notes/0199a000-0000-7000-8000-000000000010.md";
  const MEMO_KEY = "notes/0199a000-0000-7000-8000-000000000011.md";
  const memo = "---\nread_only: true\n---\n\n# Memo\n\n```mail\n- 2026-11-30T10:00:00.000Z @bob to everyone: Launch is Monday.\n```\n";
  w.object.store.rows.put([
    { id: "d-mail", path: "areas/mail", kind: "folder", at: 5 },
    { id: "f-about", path: "areas/about.md", kind: "file", at: 6, storageKey: ABOUT_KEY, noteId: "0199a000-0000-7000-8000-000000000010", etag: "e-about" },
    { id: "f-memo", path: "areas/mail/memo.md", kind: "file", at: 7, storageKey: MEMO_KEY, noteId: "0199a000-0000-7000-8000-000000000011", etag: "e-memo" },
  ]);
  await w.object.store.objects.put(ABOUT_KEY, '---\nowner: "@bob"\ndelegate: billy\n---\n\n# Areas\n');
  await w.object.store.objects.put(MEMO_KEY, memo);
  const first = await open(w, "areas/mail/memo.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const reply = `${memo.replace(/```\n$/, "")}- 2026-11-30T11:00:00.000Z @alice to everyone: Can it be Tuesday?\n\`\`\`\n`;
  const refused = await save(w, { path: "areas/mail/memo.md", text: reply, expectedEtag: first.body.etag });
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "MAIL_READ_ONLY");
  assert.match(refused.body.message, /only @bob and billy can post here/);
  assert.equal(await stored(w, MEMO_KEY), memo, "nothing was written");
  // Its words edited, the flag and the mail kept, is any editor's save as before.
  const edited = await save(w, { path: "areas/mail/memo.md", text: memo.replace("# Memo", "# Memo v2"), expectedEtag: first.body.etag });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  // The owner posts.
  await w.object.store.objects.put(ABOUT_KEY, '---\nowner: "@alice"\n---\n\n# Areas\n');
  const again = await open(w, "areas/mail/memo.md");
  const posted = await save(w, { path: "areas/mail/memo.md", text: `${again.body.text.replace(/```\n$/, "")}- 2026-11-30T11:00:00.000Z @alice to everyone: Tuesday.\n\`\`\`\n`, expectedEtag: again.body.etag });
  assert.equal(posted.status, 200, JSON.stringify(posted.body));
}));

// Agent proposals are gone (Dev, 2026-12-08: "remove the proposal thing"): an AI client's change to a project's
// priority lands at once, as a person's does. Sabotage: putting a hold back on project fields fails this.
test("an agent's change to a project's priority lands at once", { skip }, withBucket(async () => {
  const key = "notes/0199a000-0000-7000-8000-000000000009.md";
  const before = "---\nstatus: to do\npriority: p3\n---\n# Menu\n";
  const w = await world({
    rows: [
      { id: "d-projects", path: "projects", kind: "folder", at: 5 },
      { id: "f-menu", path: "projects/menu.md", kind: "file", at: 6, storageKey: key, noteId: "0199a000-0000-7000-8000-000000000009", etag: "e-menu" },
    ],
    notes: { [key]: before },
  });
  const rpc = async (token, name, args) => {
    const response = await send(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, token);
    const raw = await response.text();
    try { return JSON.parse(raw)?.result ?? JSON.parse(raw); } catch { return raw; }
  };
  const read = await rpc(w.aiToken, "read_note", { path: "projects/menu.md" });
  const etag = /etag: (\S+)/.exec(read?.content?.[0]?.text ?? "")?.[1];
  assert.ok(etag, "the agent reads the note");
  const agent = await rpc(w.aiToken, "write_note", { path: "projects/menu.md", content: before.replace("priority: p3", "priority: p0"), expected_etag: etag });
  assert.match(agent?.content?.[0]?.text ?? JSON.stringify(agent), /^written: projects\/menu\.md/, JSON.stringify(agent));
  assert.match(await stored(w, key), /priority: p0/);
  // The app's old answering door is gone with the proposals.
  assert.notEqual((await send(w, `/@${SLUG}/files/proposals`, { export: true })).status, 200);
}));

test("the app's save is held by the delegate seat's guard: another person's seat is not changed from the app (SUPA-194)", { skip }, withBucket(async () => {
  const w = await world();
  w.env.CONTEXT_DELEGATE_SEAT = "on";
  const CARD_KEY = "notes/0199a000-0000-7000-8000-000000000020.md";
  const card = '---\nkind: person\nholder: "@bob"\ndelegate: Rex\n---\n\n# Bob\n';
  w.object.store.rows.put([
    { id: "d-people", path: "areas/people", kind: "folder", at: 5 },
    { id: "f-bob", path: "areas/people/bob.md", kind: "file", at: 6, storageKey: CARD_KEY, noteId: "0199a000-0000-7000-8000-000000000020", etag: "e-bob" },
  ]);
  await w.object.store.objects.put(CARD_KEY, card);
  const first = await open(w, "areas/people/bob.md");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const refused = await save(w, { path: "areas/people/bob.md", text: card.replace("delegate: Rex", "delegate: Quill"), expectedEtag: first.body.etag });
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "SEAT_READ_ONLY");
  assert.equal(await stored(w, CARD_KEY), card, "nothing was written");
  // The rest of the card is any editor's to change, as before.
  const edited = await save(w, { path: "areas/people/bob.md", text: card.replace("# Bob", "# Bob B."), expectedEtag: first.body.etag });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
}));

test("a cell save refuses a concurrent edit instead of merging its text", { skip }, withBucket(async () => {
  const path = "todo.md";
  const w = await world();
  const doc = status => "---\nstatus: " + status + "\n---\n# Keep me";
  await w.object.store.objects.put(TODO_KEY, doc("planned"));
  const first = await open(w, path);
  const expectedEtag = first.body.etag;
  assert.equal((await save(w, { path, text: doc("cancelled"), expectedEtag })).status, 200);
  const stale = await save(w, { path, text: doc("active"), expectedEtag, onlyCurrent: true, expectedNoteId: ROWS[1].noteId });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, "conflict");
  const current = await open(w, path);
  assert.equal(current.body.text, doc("cancelled"));
  const next = await save(w, { path, text: doc("active"), expectedEtag: current.body.etag, onlyCurrent: true, expectedNoteId: ROWS[1].noteId });
  assert.equal(next.status, 200);
  assert.equal((await open(w, path)).body.text, doc("active"));
}));

test("a cell, MCP and the note editor see the same workspace property in SQLite", { skip }, withBucket(async () => {
  const { propertyEdit } = await import("../../../packages/sdk/index.js");
  const { workspaceFacts } = await import("../src/workspaceStore/facts.js");
  const { savepoints } = await import("./durableSqlite.mjs");
  const w = await world({ clientName: "ChatGPT" });
  const store = w.object.store;
  const { sql } = store;
  store.objects = texObjects(sql, { together: savepoints(sql), project: (key, saved) => store.facts.bodySaved(key, saved) });
  store.facts = workspaceFacts(sql, store.objects);
  const path = "todo.md";
  const status = () => JSON.parse(sql.exec("SELECT props FROM ws_facts WHERE key = ?", TODO_KEY).toArray()[0].props).properties.status;
  const first = (await open(w, path)).body;
  const cell = propertyEdit.apply(first.text, [["status", "active"]]);
  const saved = await save(w, { path, text: cell.text, expectedEtag: first.etag, onlyCurrent: true, expectedNoteId: ROWS[1].noteId });
  assert.equal(saved.status, 200);
  assert.equal(status(), "active");
  const rpc = async (params) => {
    const res = await send(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params }, w.aiToken);
    return (await res.json()).result?.content?.[0]?.text;
  };
  // Production links add a line to a read. The property writer needs the
  // same placed version with that line, through both MCP read shapes.
  w.env.APP_ORIGIN = "https://app.context.test";
  const note = await rpc({ name: "fetch", arguments: { id: path, args: { full: true } } });
  assert.match(note, /^link: https:\/\/app\.context\.test\//m);
  assert.match(note, /status: active/);
  const placed = /etag: (\S+)/.exec(note)[1];
  assert.ok(placed.includes(`/${ROWS[1].noteId}:`));
  const direct = await rpc({ name: "read_note", arguments: { path } });
  assert.equal(/etag: (\S+)/.exec(direct)[1], placed);
  const fetched = JSON.parse(await rpc({ name: "fetch", arguments: { id: path } }));
  assert.equal(fetched.metadata.etag, placed);
  assert.equal(fetched.text, cell.text);
  const wrong = placed.replace(`/${ROWS[1].noteId}:`, `/${ROWS[2].noteId}:`);
  assert.match(await rpc(propertyEdit.mcp(path, wrong, [["status", "done"]])), /conflict/);
  assert.equal(status(), "active");
  const edit = propertyEdit.mcp(path, placed, [["status", "done"]]);
  assert.match(await rpc(edit), /^written: todo\.md/);
  assert.equal(status(), "done");
  const after = (await open(w, path)).body;
  assert.match(after.text, /status: done/);
  assert.ok(after.text.includes("Buy milk."));
  assert.equal((await save(w, { path, text: after.text.replace("status: done", "status: paused"), expectedEtag: after.etag })).status, 200);
  assert.equal(status(), "paused");
  assert.match(await rpc(edit), /conflict/);
  assert.equal(status(), "paused");
}));
test("only an owner saves the bots daily total through the app write route", async () => {
  const ask = (path, role) =>
    new Request("https://gateway.test/files/write", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspaceId: PWID, path, text: "---\ndaily_total: 999\n---\n" }) });
  const sessionOf = (role) => ({ actorClientId: "context_console", workspaceId: PWID, role, scope: "team", scopes: [SCOPE_WRITE], grantedGroups: new Set() });
  for (const path of ["bots/about.md", "bots//about.md", "/bots/about.md"]) {
    const refused = await handleNoteWrite(ask(path, "editor"), {}, sessionOf("editor"));
    assert.equal(refused.status, 403, path);
    assert.equal((await refused.json()).code, "OWNER_ONLY");
  }
  const ordinary = await handleNoteWrite(ask("todo.md", "editor"), {}, sessionOf("editor"));
  assert.notEqual(ordinary.status, 403, "an editor still saves an ordinary note");
  const owner = await handleNoteWrite(ask("bots/about.md", "owner"), {}, sessionOf("owner"));
  assert.notEqual(owner.status, 403, "an owner is not refused by this guard");
});

test("only the note ID selected in the list can receive the edit, even with identical contents", { skip }, withBucket(async () => {
  const { workspaceFacts } = await import("../src/workspaceStore/facts.js");
  const { savepoints } = await import("./durableSqlite.mjs");
  const w = await world();
  const store = w.object.store;
  const { sql } = store;
  store.objects = texObjects(sql, { together: savepoints(sql), project: (key, saved) => store.facts.bodySaved(key, saved) });
  store.facts = workspaceFacts(sql, store.objects);
  const path = "todo.md";
  const template = "---\nstatus: planned\n---\n# Task";
  await store.objects.put(TODO_KEY, template);
  const row = () => store.facts.props({ paths: [path] }, () => true).props[0];
  const displayed = row();
  assert.equal(displayed.noteId, ROWS[1].noteId);
  const old = (await open(w, path)).body;
  assert.equal(old.noteId, displayed.noteId);
  store.rows.put([{ ...ROWS[1], path: "projects/previous.md", at: 10 }, { ...ROWS[2], path, at: 11 }]);
  await store.objects.put(ROWS[2].storageKey, template);
  assert.equal(row().version, displayed.version);
  const current = (await open(w, path)).body;
  assert.equal(current.noteId, ROWS[2].noteId);
  const change = { path, text: template.replace("planned", "done"), expectedEtag: current.etag, onlyCurrent: true };
  assert.equal((await save(w, { ...change, expectedNoteId: displayed.noteId })).status, 409);
  assert.equal((await save(w, change)).status, 400);
  assert.equal(await stored(w, TODO_KEY), template);
  assert.equal(await stored(w, ROWS[2].storageKey), template);
  assert.equal((await save(w, { ...change, expectedNoteId: current.noteId })).status, 200);
  assert.equal(await stored(w, ROWS[2].storageKey), change.text);
  assert.equal(await stored(w, TODO_KEY), template);
}));

for (const by of ["app", "MCP"]) {
  test(`a move while ${by} saves a cell refuses the edit, even if the new row is identical`, { skip }, withBucket(async () => {
    const w = await world();
    const store = w.object.store;
    const path = "todo.md";
    const template = "---\nstatus: planned\n---\n# Task";
    await store.objects.put(TODO_KEY, template);
    await store.objects.put(ROWS[2].storageKey, template);
    const rpc = async (params) => {
      const res = await send(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params }, w.aiToken);
      return (await res.json()).result?.content?.[0]?.text;
    };
    const { propertyEdit } = await import("../../../packages/sdk/index.js");
    // A separate app read can start a collaboration generation and mask
    // the raw identical-version race for the MCP-only client.
    const old = by === "app" ? (await open(w, path)).body : {};
    const placed = /etag: (\S+)/.exec(await rpc({ name: "read_note", arguments: { path } }))[1];
    const change = { path, text: template.replace("planned", "done"), expectedEtag: old.etag, onlyCurrent: true, expectedNoteId: old.noteId };
    const fetch = w.object.fetch;
    let moved = false;
    w.object.fetch = (request) => {
      const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
      if (op === "ws.collab.replace" && !moved) {
        moved = true;
        store.rows.put([{ ...ROWS[1], path: "projects/previous.md", at: 10 }, { ...ROWS[2], path, at: 11 }]);
      }
      return fetch(request);
    };
    const result = by === "app" ? await save(w, change) : await rpc(propertyEdit.mcp(path, placed, [["status", "done"]]));
    assert.equal(moved, true);
    if (by === "app") assert.equal(result.status, 409);
    else assert.match(result, /conflict/);
    assert.equal(await stored(w, TODO_KEY), template);
    assert.equal(await stored(w, ROWS[2].storageKey), template);
  }));
}

test("a live row without an explicit storage key uses its note ID on read and save", { skip }, withBucket(async () => {
  const w = await world();
  const { storageKey, ...row } = ROWS[1];
  w.object.store.rows.put([{ ...row, at: 10 }]);
  const text = "---\nstatus: planned\n---\n# Task";
  await w.object.store.objects.put(storageKey, text);
  const selected = (await open(w, row.path)).body;
  assert.equal(selected.noteId, row.noteId);
  const next = text.replace("planned", "done");
  const saved = await save(w, { path: row.path, text: next, expectedEtag: selected.etag, onlyCurrent: true, expectedNoteId: row.noteId });
  assert.equal(saved.status, 200);
  assert.equal(await stored(w, storageKey), next);
}));

test("an MCP cell cannot change a body sentence after an ambiguous closing delimiter", { skip }, withBucket(async () => {
  const { propertyEdit } = await import("../../../packages/sdk/index.js");
  const w = await world();
  const path = "todo.md";
  const text = "---\ntitle: Plan\n----\n\nstatus: Keep this sentence\n\n---\n# Next";
  await w.object.store.objects.put(TODO_KEY, text);
  const rpc = async (params) => {
    const res = await send(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params }, w.aiToken);
    return (await res.json()).result;
  };
  const before = await rpc({ name: "read_note", arguments: { path } });
  const etag = /etag: (\S+)/.exec(before.content[0].text)[1];
  for (const value of ["done", null]) {
    const refusal = await rpc(propertyEdit.mcp(path, etag, [["status", value]]));
    assert.equal(refusal.isError, true);
    assert.match(refusal.content[0].text, /frontmatter/);
    assert.equal(await stored(w, TODO_KEY), text);
  }
}));

for (const client of ["app", "MCP"]) {
  for (const [field, change = ["status", "closed"], path = "projects/demo/about.md"] of [
    ["owner:\n  name: Alex\n  region: west"],
    ["owner: []"],
    ["owner: Alex", ["owner", null]],
    ["id: ALICE-42"],
    ["id:"],
    ["id: []"],
    ["id:\n  source: imported\n  number: 42", undefined, "todo.md"],
    ["pos:\n  region: west", undefined, "organization/positions/lead/about.md"],
    ...(client === "MCP" ? [["owner: [Alex, Sam]", ["owner", []]]] : []),
  ]) {
    test(client + " changes only the selected property beside " + field.split("\n")[0], { skip }, withBucket(async () => {
      const { propertyEdit, noteProperties } = await import("../../../packages/sdk/index.js");
      const { workspaceFacts } = await import("../src/workspaceStore/facts.js");
      const { savepoints } = await import("./durableSqlite.mjs");
      const w = await world({ rows: [{ ...ROWS[1], path, at: 15 }] });
      Object.assign(w.env, { CONTEXT_NOTE_DATES: "on", CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_NUMBERS: "on" });
      const store = w.object.store;
      const { sql } = store;
      store.objects = texObjects(sql, { together: savepoints(sql), project: (key, saved) => store.facts.bodySaved(key, saved) });
      store.facts = workspaceFacts(sql, store.objects);
      const initial = "---\nstatus: ready\n" + field + "\ndate modified: 2020-01-01\n---\n# Plan\n[[brief]]\n";
      await store.objects.put(TODO_KEY, initial);
      const expected = propertyEdit.apply(initial, [change]).text;
      assert.ok(expected);
      const ctx = createWorkerCtx();
      const post = (route, body, token) => worker.fetch(new Request(`https://gateway.test/@${SLUG}${route}`, {
        method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify(body),
      }), w.env, ctx.ctx);
      const operations = [];
      const fetch = w.object.fetch;
      w.object.fetch = request => {
        const op = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op;
        if (op === "ws.collab.replace") operations.push(op);
        return fetch(request);
      };
      if (client === "MCP") {
        const rpc = async params => {
          const response = await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params }, w.aiToken);
          return (await response.json()).result.content[0].text;
        };
        const placed = /etag: (\S+)/.exec(await rpc({ name: "read_note", arguments: { path } }))[1];
        assert.match(await rpc(propertyEdit.mcp(path, placed, [change])), /^written:/);
      } else {
        const selected = (await open(w, path)).body;
        const body = { workspaceId: PWID, path, expectedEtag: selected.etag, expectedNoteId: selected.noteId, onlyCurrent: true };
        if (field === "id: ALICE-42") {
          assert.equal((await post(NOTE_WRITE_PATH, { ...body, text: expected.replace(field, "id: ALICE-44") }, w.token)).status, 409);
          assert.equal(await stored(w, TODO_KEY), initial);
        }
        assert.equal((await post(NOTE_WRITE_PATH, { ...body, text: expected }, w.token)).status, 200);
      }
      await ctx.settle();
      assert.equal(await stored(w, TODO_KEY), expected);
      assert.equal(operations.length, 1);
      const facts = sql.exec("SELECT props FROM ws_facts WHERE key = ?", TODO_KEY).toArray()[0];
      assert.deepEqual(JSON.parse(facts.props).properties, { ...noteProperties(expected) });
      assert.ok(sql.exec("SELECT target FROM ws_links WHERE key = ?", TODO_KEY).toArray().length);
    }));
  }
}

test("MCP refuses a cell that would also reformat the page body", { skip }, withBucket(async () => {
  const { propertyEdit } = await import("../../../packages/sdk/index.js");
  const { PAGE_SKILL_STAMP } = await import("../src/pageSkill.js");
  const path = "areas/trip.page.md";
  const initial = ["---", "status: ready", "skill: " + PAGE_SKILL_STAMP, "---", "# Plan", "", "```places Day", "need: 20 players", "- Escape Room | Team puzzle rooms", "```", ""].join("\n");
  const w = await world({ rows: [{ ...ROWS[1], path, at: 15 }], notes: { [TODO_KEY]: initial } });
  const rpc = async params => {
    const res = await send(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params }, w.aiToken);
    return (await res.json()).result.content[0].text;
  };
  const etag = /etag: (\S+)/.exec(await rpc({ name: "read_note", arguments: { path } }))[1];
  assert.match(await rpc(propertyEdit.mcp(path, etag, [["status", "closed"]])), /outside the patch/);
  assert.equal(await stored(w, TODO_KEY), initial);
}));
test("front matter query pages agree through SDK and MCP, including prices, ties, child pages and visibility", { skip }, withBucket(() => checkNoteQuery({ world, send, answer, PWID, USER, SLUG, SECRET_KEY, open, stored, save, TODO_KEY })));

test("a mobile meeting cannot inherit team access", { skip }, withBucket(async () => {
  const w = await world();
  const path = "meetings/2026-09/2026-09-06-call-12345678.md";
  const text = "---\ntype: meeting\nmeeting-id: mtg_12345678\n---\n# Call\n";
  assert.deepEqual(await save(w, { path, text }), NOT_SERVED);
}));
