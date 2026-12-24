// `POST /files/granted-read` and `POST /files/granted-list` (src/live/grantReadRoute.js): an outsider's grant judged and read in the
// granting workspace's object. Proves: the flag off, a dead token, a token for another person, a reader with blocks
// the control plane does not name or whose object's rows do not name their writers, the reserved reviewer and a workspace not on its object all answer 409 `not_object` (Convex judges, as before); a
// view grant reads the note with its comment threads taken out and no etag, an edit grant keeps them and gets the
// etag; a revoked grant is refused at once with 404; a held-back note, a missing one and another workspace's note
// answer byte-identical 404s; a folder grant lists only what the guest sees; the reader's addresses come from the
// control plane for the session's own token, never from the body; only the app's own client reads through a grant; and
// a malformed body is a 400.
//
// Sabotage, each confirmed to fail here: skipping the workspace-exists check (the made-up id test fails), skipping
// the flag check (the flag test fails), skipping the reader-matches-
// session check (the other-person test fails), skipping the blocks check (the not_object test fails), dropping the
// console-client check (the 403 test fails), and returning the text unstripped for a viewer (the comments test fails).
// A reader with blocks is judged by the object once the control plane names who they blocked and the object's rows
// name each grant's writer: a grant the blocked person wrote is a 404, one somebody else wrote still reads (SUPA-93
// step 2). Sabotage: not passing `blocked` on to the object (the blocked-writer read returns 200, and that test fails).
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { GRANT_LIST_PATH, GRANT_READ_PATH, GRANTED_IN_OBJECTS_FLAG, handleGrantRoute } from "../src/live/grantReadRoute.js";
import { SCOPE_READ } from "../src/session.js";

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

// Fake identifiers and addresses only.
const ID = (n) => `0199d000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const OUTSIDER = "uOutsider2";
const TOKEN = "fake-access-token-outsider";

/** A fake WORKSPACE_STORE namespace: each workspace's object with its own SQLite, built by `seed`. */
function namespace() {
  const stores = new Map();
  return {
    stores,
    idFromName: (name) => ({ name }),
    get(id) {
      const store = stores.get(id.name);
      return { fetch: (request) => (store ? serveWorkspaceStore(store, request) : Promise.resolve(Response.json({ error: "no_object" }, { status: 500 }))) };
    },
  };
}

function seed(ns, workspaceId, { homes = "object" } = {}) {
  const sql = durableSql();
  const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), access: workspaceAccess(sql), members: workspaceMembers(sql) };
  store.rows.setHome(homes);
  store.members.setHome(homes === "object" ? "object" : "convex");
  store.rows.pinWorkspace(workspaceId);
  store.rows.put([
    { id: "f1", noteId: ID(1), path: "clients", kind: "folder", at: 10 },
    { id: "n2", noteId: ID(2), path: "clients/acme.md", kind: "file", at: 10 },
    { id: "n3", noteId: ID(3), path: "clients/held.md", kind: "file", at: 10 },
    { id: "n6", noteId: ID(6), path: "plans/q1.md", kind: "file", at: 10 },
    { id: "n7", noteId: ID(7), path: "plans/edit.md", kind: "file", at: 10 },
  ]);
  // A comment thread as the editor writes it: a fenced `comments` block under the note.
  const text = "# Plan\n\nThe <!--c:th01-->words<!--/c:th01-->.\n\n```comments\nth01 \"words\"\n- 2026-11-29T00:00Z ana: a thread only an editor keeps\n```\n";
  for (const n of [2, 3, 6, 7]) store.objects.put(`notes/${ID(n)}.md`, text, {});
  grant(store, 5);
  ns.stores.set(`workspace:${workspaceId}`, store);
  return store;
}

function grant(store, version, { revokeQ1 = false, writer = undefined } = {}) {
  store.access.put({
    version,
    ...(writer ? { granters: true } : {}),
    rows: [
      { token: ID(1), kind: "folder", path: "clients", base: null, grantees: [{ kind: "user", id: OUTSIDER, role: "view", ...(writer ? { grantedBy: writer } : {}) }] },
      { token: ID(3), kind: "file", path: "clients/held.md", base: "private", grantees: [] },
      ...(revokeQ1 ? [] : [{ token: ID(6), kind: "file", path: "plans/q1.md", base: null, grantees: [{ kind: "email", id: "outsider2@example.test", role: "view" }] }]),
      { token: ID(7), kind: "file", path: "plans/edit.md", base: null, grantees: [{ kind: "user", id: OUTSIDER, role: "edit" }] },
    ],
    pending: [],
    accounts: false,
    sealsChats: false,
    moving: 0,
  });
  store.rows.putRules(store.access.render("guest"), "guest");
}

function sessionOf({ flags = [GRANTED_IN_OBJECTS_FLAG], userId = OUTSIDER, scopes = [SCOPE_READ], clientId = "context_console", helper = undefined } = {}) {
  const session = { scopes, role: "owner", actorClientId: clientId, actorUserId: userId, flags, ...(helper ? { helper } : {}) };
  Object.defineProperty(session, "accessToken", { value: TOKEN, enumerable: false });
  return session;
}

/** The control plane's answer for the session's own token only. */
function controlPlaneOf(reader = { userId: OUTSIDER, emails: ["Outsider2@example.test"], blocks: false, reviewer: false }, workspaces = ["w1", "w2"]) {
  const asked = [];
  return {
    asked,
    async grantReader(token, workspaceId) {
      asked.push(token);
      return token === TOKEN ? { workspace: workspaces.includes(workspaceId), ...reader } : null;
    },
  };
}

const post = (path, body) => new Request(`https://mcp.example.test${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function call(path, body, { session = sessionOf(), controlPlane = controlPlaneOf(), ns } = {}) {
  const response = await handleGrantRoute(post(path, body), path, session, { env: { WORKSPACE_STORE: ns }, controlPlane });
  return { status: response.status, body: await response.json() };
}

function world() {
  const ns = namespace();
  const w1 = seed(ns, "w1");
  seed(ns, "w2");
  return { ns, w1 };
}

test("a view grant reads the note without its comment threads and without an etag", { skip }, async () => {
  const { ns } = world();
  const answer = await call(GRANT_READ_PATH, { workspaceId: "w1", path: "clients/acme.md" }, { ns });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.path, "clients/acme.md");
  assert.equal(answer.body.editable, false);
  assert.equal(answer.body.etag, null);
  assert.match(answer.body.text, /The words\./);
  assert.doesNotMatch(answer.body.text, /a thread only an editor keeps/);
});

test("an edit grant keeps the threads and gets the etag to save with", { skip }, async () => {
  const { ns } = world();
  const answer = await call(GRANT_READ_PATH, { workspaceId: "w1", noteId: ID(7) }, { ns });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.editable, true);
  assert.equal(typeof answer.body.etag, "string");
  assert.match(answer.body.text, /a thread only an editor keeps/);
});

test("an email grant opens by the address the control plane names for the session's own token", { skip }, async () => {
  const { ns } = world();
  const controlPlane = controlPlaneOf();
  const answer = await call(GRANT_READ_PATH, { workspaceId: "w1", path: "plans/q1.md" }, { ns, controlPlane });
  assert.equal(answer.status, 200);
  assert.deepEqual(controlPlane.asked, [TOKEN]);
  // An address in the body is not a key the route takes.
  assert.equal((await call(GRANT_READ_PATH, { workspaceId: "w1", path: "plans/q1.md", emails: ["outsider2@example.test"] }, { ns })).status, 400);
  // Without that address, no grant: refused.
  const noAddress = controlPlaneOf({ userId: OUTSIDER, emails: [], blocks: false, reviewer: false });
  assert.equal((await call(GRANT_READ_PATH, { workspaceId: "w1", path: "plans/q1.md" }, { ns, controlPlane: noAddress })).status, 404);
});

test("a revoked grant is refused at once", { skip }, async () => {
  const { ns, w1 } = world();
  assert.equal((await call(GRANT_READ_PATH, { workspaceId: "w1", path: "plans/q1.md" }, { ns })).status, 200);
  grant(w1, 6, { revokeQ1: true });
  const after = await call(GRANT_READ_PATH, { workspaceId: "w1", path: "plans/q1.md" }, { ns });
  assert.deepEqual(after, { status: 404, body: { error: "share_unavailable" } });
});

test("a held-back note, a missing one and another workspace's note answer the same 404", { skip }, async () => {
  const { ns } = world();
  const held = await call(GRANT_READ_PATH, { workspaceId: "w1", path: "clients/held.md" }, { ns });
  const missing = await call(GRANT_READ_PATH, { workspaceId: "w1", path: "clients/nothing.md" }, { ns });
  // w2 holds the same rows; its grant on this note is taken back, while w1's still stands.
  grant(ns.stores.get("workspace:w2"), 6, { revokeQ1: true });
  const otherTenant = await call(GRANT_READ_PATH, { workspaceId: "w2", path: "plans/q1.md" }, { ns });
  for (const answer of [held, missing, otherTenant]) assert.deepEqual(answer, { status: 404, body: { error: "share_unavailable" } });
});

test("an id that names no workspace is refused like any other, and no object is opened for it", { skip }, async () => {
  const { ns } = world();
  let opened = 0;
  const counting = { idFromName: ns.idFromName, get: (id) => ((opened += 1), ns.get(id)) };
  const answer = await call(GRANT_READ_PATH, { workspaceId: "wMadeUp", path: "plans/q1.md" }, { ns: counting });
  assert.deepEqual(answer, { status: 404, body: { error: "share_unavailable" } });
  assert.equal(opened, 0);
});

test("a grant in one workspace never reads another's note, even at the same path", { skip }, async () => {
  const ns = namespace();
  seed(ns, "w1");
  const w2 = seed(ns, "w2");
  // w2 grants nothing to this reader.
  w2.access.put({ version: 9, rows: [{ token: ID(3), kind: "file", path: "clients/held.md", base: "private", grantees: [] }], pending: [], accounts: false, sealsChats: false, moving: 0 });
  w2.rows.putRules(w2.access.render("guest"), "guest");
  assert.equal((await call(GRANT_READ_PATH, { workspaceId: "w1", path: "plans/edit.md" }, { ns })).status, 200);
  assert.deepEqual(await call(GRANT_READ_PATH, { workspaceId: "w2", path: "plans/edit.md" }, { ns }), { status: 404, body: { error: "share_unavailable" } });
  assert.deepEqual(await call(GRANT_LIST_PATH, { workspaceId: "w2", path: "clients" }, { ns }), { status: 404, body: { error: "share_unavailable" } });
});

test("a folder grant lists only what the guest may see", { skip }, async () => {
  const { ns } = world();
  const answer = await call(GRANT_LIST_PATH, { workspaceId: "w1", path: "clients" }, { ns });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, { path: "clients", entries: [{ path: "clients/acme.md", name: "acme.md", kind: "file" }] });
  // A note is not a folder to list, and a folder is not a note to read.
  assert.equal((await call(GRANT_LIST_PATH, { workspaceId: "w1", path: "clients/acme.md" }, { ns })).status, 404);
  assert.equal((await call(GRANT_READ_PATH, { workspaceId: "w1", path: "clients" }, { ns })).status, 404);
});

test("what the object cannot judge yet goes back to Convex as not_object", { skip }, async () => {
  const { ns } = world();
  const body = { workspaceId: "w1", path: "clients/acme.md" };
  const notObject = { status: 409, body: { error: "not_object" } };
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns, session: sessionOf({ flags: [] }) }), notObject, "the flag off");
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns, controlPlane: { grantReader: async () => null } }), notObject, "a dead token");
  const someoneElse = controlPlaneOf({ userId: "uSomeoneElse", emails: [], blocks: false, reviewer: false });
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns, controlPlane: someoneElse }), notObject, "a token for another person");
  const blocks = controlPlaneOf({ userId: OUTSIDER, emails: [], blocks: true, reviewer: false });
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns, controlPlane: blocks }), notObject, "a reader who blocked somebody, not named");
  const named = controlPlaneOf({ userId: OUTSIDER, emails: [], blocks: true, blocked: ["uBlocked1"], reviewer: false });
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns, controlPlane: named }), notObject, "a reader with blocks, rows with no writers");
  const reviewer = controlPlaneOf({ userId: OUTSIDER, emails: [], blocks: false, reviewer: true });
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns, controlPlane: reviewer }), notObject, "the reserved reviewer");
  const bucket = namespace();
  seed(bucket, "w1", { homes: "bucket" });
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns: bucket }), notObject, "a workspace not on its object");
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns: undefined }), notObject, "no object binding");
});

test("a malformed body is a 400, a read-less session a 403, and only POST is taken", { skip }, async () => {
  const { ns } = world();
  for (const body of [{}, { workspaceId: "w1" }, { workspaceId: "w1", path: "a.md", noteId: ID(2) }, { workspaceId: "../w1", path: "a.md" }, { workspaceId: "w1", noteId: "NOT AN ID" }]) {
    assert.equal((await call(GRANT_READ_PATH, body, { ns })).status, 400, JSON.stringify(body));
  }
  assert.equal((await call(GRANT_READ_PATH, { workspaceId: "w1", path: "clients/acme.md" }, { ns, session: sessionOf({ scopes: [] }) })).status, 403);
  // Only the app's own client reads through a grant: an AI client, a group chat's grant and a bot's helper never do.
  for (const session of [sessionOf({ clientId: "mcp_client_fake_ai" }), sessionOf({ clientId: "context_texts_group" }), sessionOf({ helper: { name: "Claude", botName: "Bot" } })]) {
    assert.equal((await call(GRANT_READ_PATH, { workspaceId: "w1", path: "clients/acme.md" }, { ns, session })).status, 403);
  }
  const get = await handleGrantRoute(new Request(`https://mcp.example.test${GRANT_READ_PATH}`), GRANT_READ_PATH, sessionOf(), { env: { WORKSPACE_STORE: ns }, controlPlane: controlPlaneOf() });
  assert.equal(get.status, 405);
});

test("a reader with blocks is judged by the object when its rows name each grant's writer", { skip }, async () => {
  const { ns, w1 } = world();
  grant(w1, 6, { writer: "uBlocked1" });
  const body = { workspaceId: "w1", path: "clients/acme.md" };
  const blocker = controlPlaneOf({ userId: OUTSIDER, emails: [], blocks: true, blocked: ["uBlocked1"], reviewer: false });
  assert.deepEqual(await call(GRANT_READ_PATH, body, { ns, controlPlane: blocker }), { status: 404, body: { error: "share_unavailable" } }, "a grant the blocked person wrote");
  // The edit grant on plans/edit.md records no writer, so it is kept.
  assert.equal((await call(GRANT_READ_PATH, { workspaceId: "w1", path: "plans/edit.md" }, { ns, controlPlane: blocker })).status, 200);
  // Somebody else blocked: the folder grant reads as before.
  const other = controlPlaneOf({ userId: OUTSIDER, emails: [], blocks: true, blocked: ["uSomeoneElse"], reviewer: false });
  assert.equal((await call(GRANT_READ_PATH, body, { ns, controlPlane: other })).status, 200);
});
