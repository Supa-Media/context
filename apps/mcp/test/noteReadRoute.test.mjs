// The app opening a note through the gateway's front door, read in the workspace object (`live/noteReadRoute.js`).
//
// 2026-11-11 (Dev2): typing in a note, "This note cannot be opened safely for collaborative editing" appeared and the
// note went blank. The app opened notes through the control plane, which ran its own copy of the editing-history
// engine against the object while the gateway saved the typing with another; a read caught between two saves gave up,
// and the app closed the note. These cases send the request the app sends and check the answer is the note, read by
// the object's one engine. What the object's one call leaves (a sheet opened as text, a Tex note, an old address) is
// read from the request's own store since 2026-12-31 (SUPA-93): nothing goes back to the control plane.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `canSee` dropped from `handleNoteRead` → "the gateway judges the reader itself…" fails (the object is asked
//     for the held-back note). The front-door case still passes then, because the object's own lookup holds the note
//     back too; the gateway's judgement is checked on its own for that reason.
//  2. `start: true` dropped from the object read → "a note nobody has edited together opens ready to edit live…"
//     fails (the Markdown etag comes back, so the app would not edit it live).
//  3. The engine's refusal answered as the Markdown → "a read the engine cannot finish…" fails.
//  4. `isEncryptedNote` not asked → "a password-encrypted note is its ciphertext, read-only" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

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
import { handleNoteRead, NOTE_READ_PATH } from "../src/live/noteReadRoute.js";
import { STORED_READ_BYTES } from "../src/live/storedNoteRead.js";
import { batchReadsOn } from "../src/http/batchReads.js";
import { serveCollabReadMany } from "../src/workspaceStore/collabRead.js";
import { handleNoteReadMany, NOTE_READ_MANY_PATH, READ_MANY_BYTES, READ_MANY_IN_FLIGHT, READ_MANY_PATHS, READ_MANY_PER_MINUTE, readManyInFlight, resetBatchCounts, takeBatch } from "../src/live/noteReadManyRoute.js";
import { PRE_PARSED_RULES, PrivacyOverrides } from "../src/privacy/engine.js";
import { workspaceForwarding } from "../src/workspaceStore/forwardingRows.js";
import { renderEncryptedNote } from "../src/encryption/format.js";
import * as Y from "yjs";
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
          forwarding: workspaceForwarding(sql),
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
// Team-visible, so the case is about the address and not about who may see the note.
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }], notes: [{ path: "todo.md", visibility: "team" }, { path: "areas/secret.md", visibility: "private" }] };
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
async function world({ notesHome = "object", batchReads = null } = {}) {
  const ns = namespace();
  const env = {
    ...(batchReads ? { CONTEXT_BATCH_READS: batchReads } : {}),
    WORKSPACE_STORE: ns,
    GATEWAY_SECRET: SECRET,
    CONTROL_PLANE_URL: "https://control.invalid",
    CONTROL_PLANE_SECRET: "x".repeat(40),
  };
  const token = objectToken("access", PWID, "a".repeat(43));
  const access = workspaceClient(env, PWID).access;
  await access.pin(USER);
  await access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "owner", groups: [], at: 1 }]);
  await access.connections.put([
    { grantId: "gAlice", clientId: "context-console", clientName: "Context", workspaceId: PWID, scopes: ["context:read", "context:write"], tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
  ]);
  await access.setHome(ACCESS_HOMES.OBJECT);
  const client = workspaceClient(env, PWID);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${PWID}`));
  object.store.rows.pinWorkspace(PWID);
  object.store.rows.put(ROWS);
  object.store.rows.putRules(RULES);
  object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "owner", groups: [], at: 1 }]);
  object.store.members.setHome("object");
  await object.store.objects.put("notes/0199a000-0000-7000-8000-000000000001.md", "# Todo\n\nBuy milk.\n");
  await object.store.objects.put("notes/0199a000-0000-7000-8000-000000000002.md", "# Daniel\n");
  await object.store.objects.put("notes/0199a000-0000-7000-8000-000000000003.md", "# Secret\n\nNot for members.\n");
  object.store.rows.markBackfilled(1);
  // The object answers its forwarding ledger once it holds its notes' facts.
  object.store.facts = {};
  object.store.forwarding.put({ version: 1, entries: [] });
  object.store.binding.put({ sealed: await sealBinding(answerFor(PWID, notesHome), { secret: SECRET, workspaceId: PWID }), at: Date.now(), epoch: object.store.binding.get().epoch });
  return { ns, env, token, object };
}

const MISSING = { outcome: "error", code: "FILE_NOT_FOUND", message: "That file does not exist." };

const post = (w, address, body) =>
  worker.fetch(
    new Request(`https://gateway.test${address}`, {
      method: "POST",
      headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    w.env,
    createWorkerCtx(),
  );

const open = (w, path, prefix = `/@${SLUG}`) => post(w, `${prefix}${NOTE_READ_PATH}`, { path });

test("the open's address is never read as a workspace name", () => {
  assert.deepEqual(splitWorkspacePath(NOTE_READ_PATH), { slug: null, path: NOTE_READ_PATH });
});

test("a note nobody has edited together opens ready to edit live, read by the object in one call", { skip }, async () => {
  const w = await world();
  w.ns.ops.length = 0;
  const response = await open(w, "todo.md");
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.kind, "file");
  assert.equal(body.path, "todo.md");
  assert.equal(body.text, "# Todo\n\nBuy milk.\n");
  assert.match(body.etag, /^c2\./, "the editing history's version, so the app edits it live");
  assert.equal(typeof body.rawEtag, "string");
  assert.equal(typeof body.documentId, "string");
  assert.deepEqual([body.visibility, body.inherited, body.exception, body.readOnly, body.encrypted], ["team", "private", true, false, false]);
  assert.ok(w.ns.ops.includes("ws.collab.read"), "the object read it");
  assert.ok(!w.ns.ops.includes("get"), `the gateway read storage itself: ${w.ns.ops.join(", ")}`);

  // A second open reads the same history: same document, same version.
  const again = await (await open(w, "todo.md")).json();
  assert.equal(again.documentId, body.documentId);
  assert.equal(again.etag, body.etag);
});

// Sabotage, confirmed: `start: !peek` replaced by `start: true` fails here (the peek starts an editing history).
test("a peek for a folder page's description reads the words and starts nothing", { skip }, async () => {
  const w = await world();
  const response = await post(w, `/@${SLUG}${NOTE_READ_PATH}`, { path: "todo.md", peek: true });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.text, "# Todo\n\nBuy milk.\n");
  assert.doesNotMatch(body.etag, /^c2\./, "no editing history was started for a look");
  assert.equal(body.documentId, undefined);
  // The next real open still starts one.
  assert.match((await (await open(w, "todo.md")).json()).etag, /^c2\./);
  const odd = await post(w, `/@${SLUG}${NOTE_READ_PATH}`, { path: "todo.md", peek: "yes" });
  assert.equal(odd.status, 400);
});

// SUPA-182 part 4: the Projects panel reads its pull requests from a sheet, and every app read of a sheet went to the
// control plane, whose failure the panel showed as "None linked". A peek at a sheet is served here, as stored.
test("a sheet reads its text, peeked at or opened; a held-back one answers as a missing one", { skip }, async () => {
  const w = await world();
  const sheetId = "0199a000-0000-7000-8000-000000000004";
  const heldId = "0199a000-0000-7000-8000-000000000005";
  w.object.store.rows.put([
    { id: "f-prs", path: "areas/prs.csv", kind: "file", at: 5, storageKey: `notes/${sheetId}.md`, noteId: sheetId, etag: "e-prs" },
    { id: "f-held", path: "areas/held.csv", kind: "file", at: 6, storageKey: `notes/${heldId}.md`, noteId: heldId, etag: "e-held" },
  ]);
  await w.object.store.objects.put(`notes/${sheetId}.md`, "repo,number,project\nacme/shop,7,SUPA-182\n");
  await w.object.store.objects.put(`notes/${heldId}.md`, "repo,number,project\nacme/shop,9,SUPA-9\n");
  w.ns.ops.length = 0;
  const peeked = await post(w, `/@${SLUG}${NOTE_READ_PATH}`, { path: "areas/prs.csv", peek: true });
  const body = await peeked.json();
  assert.equal(peeked.status, 200, JSON.stringify(body));
  assert.equal(body.text, "repo,number,project\nacme/shop,7,SUPA-182\n");
  assert.equal(body.documentId, undefined, "no editing history was started for a look");
  const opened = await open(w, "areas/prs.csv");
  const sheet = await opened.json();
  assert.deepEqual([opened.status, sheet.text, sheet.path, sheet.noteId], [200, "repo,number,project\nacme/shop,7,SUPA-182\n", "areas/prs.csv", sheetId]);
  // A member is held back from a private sheet exactly as from a missing one, and its words are never asked for.
  RULES.notes.push({ path: "areas/held.csv", visibility: "private" });
  try {
    w.object.store.rows.putRules(RULES);
    await workspaceClient(w.env, PWID).rules.put(RULES, "member");
    w.object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "member", groups: [], at: 1 }]);
    await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "member", groups: [], at: 1 }]);
    w.ns.ops.length = 0;
    const held = await post(w, `/@${SLUG}${NOTE_READ_PATH}`, { path: "areas/held.csv", peek: true });
    const missing = await post(w, `/@${SLUG}${NOTE_READ_PATH}`, { path: "areas/nobody.csv", peek: true });
    const heldBody = await held.json();
    assert.deepEqual([held.status, heldBody], [404, { error: "not_found" }]);
    assert.deepEqual([missing.status, await missing.json()], [held.status, heldBody], "held back and missing answer alike");
    assert.ok(!w.ns.ops.includes("ws.collab.read"), "the object was asked for a sheet's words this reader may not have");
  } finally {
    RULES.notes.pop();
  }
});

test("the bare address (no workspace in it) opens the same note", { skip }, async () => {
  const w = await world();
  const response = await open(w, "areas/daniel-2.md", "");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "# Daniel\n");
});

test("a note this reader may not see answers exactly as a missing one, and is never read", { skip }, async () => {
  const w = await world();
  // A member, not the owner: the private note is held back from them.
  w.object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "member", groups: [], at: 1 }]);
  w.ns.ops.length = 0;
  const hidden = await open(w, "areas/secret.md");
  const hiddenBody = await hidden.json();
  const missing = await open(w, "areas/nobody.md");
  const missingBody = await missing.json();
  assert.deepEqual([hidden.status, hiddenBody], [404, { error: "not_found" }]);
  assert.deepEqual([missing.status, missingBody], [hidden.status, hiddenBody], "held back and missing answer alike");
  assert.ok(!w.ns.ops.includes("ws.collab.read") && !w.ns.ops.includes("get"), `the note's words were asked for: ${w.ns.ops.join(", ")}`);
});

test("a file that is not there is not found, and what this route does not take is refused", { skip }, async () => {
  const w = await world();
  for (const path of ["areas/photo.png"]) {
    const response = await open(w, path);
    assert.deepEqual([response.status, await response.json()], [404, { error: "not_found" }], path);
  }
  const plumbing = await open(w, ".context/collaboration/v1/heads/x.json");
  assert.equal(plumbing.status, 400);
  const extra = await post(w, `/@${SLUG}${NOTE_READ_PATH}`, { path: "todo.md", text: "x" });
  assert.equal(extra.status, 400, "nothing rides along");
});

/** Alice's world with a sheet beside her notes, and a renamed note's old addresses. */
async function widerWorld(role = "owner") {
  const w = await world();
  const { store } = w.object;
  const noteId = "0199a000-0000-7000-8000-000000000005";
  store.rows.put([{ id: "f-5", path: "areas/prs.csv", kind: "file", at: 5, storageKey: `notes/${noteId}.md`, noteId, etag: "e-5" }]);
  await store.objects.put("notes/0199a000-0000-7000-8000-000000000005.md", "repo,number\nacme/shop,7\n");
  store.forwarding.put({ version: 2, entries: [{ from: "areas/dan.md", to: "areas/daniel-2.md", kind: "note", at: 1 }, { from: "areas/open.md", to: "areas/secret.md", kind: "note", at: 1 }] });
  store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role, groups: [], at: 1 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role, groups: [], at: 1 }]);
  return w;
}

test("a batch reads a sheet from the store, and never follows an old address", { skip }, async () => {
  const w = await widerWorld();
  resetBatchCounts();
  const batch = await (await readMany(w, { paths: ["areas/prs.csv", "areas/dan.md"] })).json();
  assert.deepEqual(batch.results.map((r) => [r.path, r.note?.text ?? r.code]), [["areas/prs.csv", "repo,number\nacme/shop,7\n"], ["areas/dan.md", "FILE_NOT_FOUND"]]);
});

// Sabotage: `readable(landed)` dropped in `storedNoteRead.js` → the member reads the private note here.
test("a renamed note's old address opens it where it is now, and only for a reader who may see it there", { skip }, async () => {
  const w = await widerWorld("member");
  const moved = await (await open(w, "areas/dan.md")).json();
  assert.deepEqual([moved.path, moved.text], ["areas/daniel-2.md", "# Daniel\n"]);
  const held = await open(w, "areas/open.md");
  assert.deepEqual([held.status, await held.json()], [404, { error: "not_found" }]);
  // A note this reader may not see is not found, even where its address once moved on.
  const hidden = await open(w, "areas/secret.md");
  assert.deepEqual([hidden.status, await hidden.json()], [404, { error: "not_found" }]);
});

// What lets a person outside `@context-lc` read it: `pinnedReach.ts` sends their own grant to its address.
test("a person's own grant opens a pinned workspace by its name, for what its rules show a guest and nothing more", { skip }, async () => {
  const w = await world();
  const wsid = "wPinned";
  const at = (n) => `0199a000-0000-7000-8000-00000000001${n}`;
  // `index.md` is open to All Context users; `team` here means the members, so a guest's rules never say it.
  const held = (index, staff) => ({ etag: "p.1", accessVersion: 1, folders: [], notes: [{ path: "index.md", visibility: index }, { path: "staff.md", visibility: staff }] });
  await workspaceClient(w.env, PWID).access.reach.put([
    { workspaceId: PWID, slug: SLUG, kind: "personal", role: "owner", groups: [], at: 1 },
    { workspaceId: wsid, slug: "context-lc", kind: "shared", role: "member", groups: ["#reads-as-guest", "everyone"], pinned: true, at: 1 },
  ]);
  const client = workspaceClient(w.env, wsid);
  await client.setHome("object");
  await client.setEncryption("none");
  const { store } = w.ns.get(w.ns.idFromName(`workspace:${wsid}`));
  store.rows.pinWorkspace(wsid);
  store.rows.put(["index.md", "staff.md"].map((path, n) => ({ id: `p-${n}`, path, kind: "file", at: n + 1, storageKey: `notes/${at(n)}.md`, noteId: at(n), etag: `p-${n}` })));
  store.rows.putRules(held("team", "team"));
  store.rows.putRules(held("@everyone", "private"), "guest");
  store.facts = {};
  store.forwarding.put({ version: 1, entries: [] });
  store.members.setHome("object");
  await store.objects.put(`notes/${at(0)}.md`, "# Welcome\n");
  await store.objects.put(`notes/${at(1)}.md`, "# Staff\n");
  store.rows.markBackfilled(1);
  store.binding.put({ sealed: await sealBinding({ ...answerFor(wsid), privacy: held("team", "team") }, { secret: SECRET, workspaceId: wsid }), at: Date.now(), epoch: store.binding.get().epoch });
  const seen = await open(w, "index.md", "/@context-lc");
  assert.deepEqual([seen.status, (await seen.json()).text], [200, "# Welcome\n"]);
  for (const path of ["staff.md", "nobody.md"]) {
    const response = await open(w, path, "/@context-lc");
    assert.deepEqual([response.status, await response.json()], [404, { error: "not_found" }], path);
  }
  assert.equal((await open(w, "index.md", "/@somebody-else")).status, 403);
});

/** The handler alone, over a store whose object answers `answer` for the read. */
function handlerStore(answer, home = "object") {
  return {
    objectReading: { client: {}, home, behind: false },
    get: async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules: [{ prefix: "1-projects", vis: "team" }], overrides: new PrivacyOverrides() } } : null),
    oneRead(store) {
      return { noteAt: async () => ({ key: "notes/x.md", etag: "e", noteId: "x" }), readInObject: async () => answer, get: store.get };
    },
  };
}

const request = (body) => new Request("https://gateway.test/files/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const manyRequest = (body) => new Request("https://gateway.test/files/read-many", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const PLAN = "1-projects/plan.md";
const TEAM = { scope: "team", scopes: ["context:read"], grantedGroups: new Set() };

test("a background edit reads live history without recording a person opening a note or its mail", async () => {
  const store = handlerStore(null);
  const session = { ...TEAM, actorUserId: "u1", workspaces: [{ slug: "nora", kind: "personal", role: "owner" }] };
  const started = [], counted = [], deferred = [];
  store.defer = (work) => deferred.push(work);
  store.objectReading = { ...store.objectReading, scope: "team", names: [], workspaceId: "w1", userId: "u1",
    client: { opens: { record: async () => counted.push("open") }, mail: { read: async () => counted.push("receipt") } } };
  const view = store.oneRead(store);
  store.oneRead = () => ({ ...view, readInObject: async (_path, { start }) => {
    started.push(start);
    return { markdown: { etag: "raw", text: "```mail\n- hello\n```\n" }, collaboration: { etag: "c2.version", text: "live" } };
  } });
  const read = async (options) => {
    const response = await handleNoteRead(request({ path: PLAN, ...options }), store, session);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).etag, "c2.version");
    await Promise.all(deferred);
  };
  await read({ background: true });
  assert.deepEqual(started, [true]);
  assert.deepEqual(counted, []);
  await read({ peek: true });
  assert.deepEqual(started, [true, false]);
  assert.deepEqual(counted, []);
  await read({});
  assert.deepEqual(started, [true, false, true]);
  assert.deepEqual(counted, ["open", "receipt"]);
});

test("invalid or mixed background modes are refused", async () => {
  for (const options of [{ background: false }, { background: "yes" }, { background: null }, { background: true, peek: true }]) {
    const response = await handleNoteRead(request({ path: PLAN, ...options }), handlerStore(null), TEAM);
    assert.equal(response.status, 400);
  }
});

test("a read the engine cannot finish is unavailable, never the note's Markdown and never a refusal", async () => {
  const store = handlerStore({ served: true, markdown: { etag: "raw", size: 3, text: "old" }, error: { code: "DEPENDENCY_PENDING", message: "waiting" } });
  const response = await handleNoteRead(request({ path: PLAN }), store, TEAM);
  assert.deepEqual([response.status, await response.json()], [503, { error: "unavailable" }]);
});

// The app drops its copy of a missing note, so a busy object must never read as one (review of context#2891).
// Sabotage: `noteAt(path).catch(() => null)` put back, or `present` swallowing the throw → 404 here.
test("a lookup that fails is unavailable, never missing, opened or in a batch, and alike for a held-back note", async () => {
  const busy = async () => { throw new Error("Durable Object is overloaded"); };
  const rowFails = () => {
    const store = handlerStore(null);
    const view = store.oneRead(store);
    store.oneRead = () => ({ ...view, noteAt: busy, readManyInObject: async () => new Map() });
    return store;
  };
  const probeFails = () => {
    const store = handlerStore(null);
    const view = store.oneRead(store);
    store.oneRead = () => ({ ...view, noteAt: async () => null, existsMetadata: busy });
    return store;
  };
  for (const make of [rowFails, probeFails]) {
    for (const path of [PLAN, "2-areas/private.md"]) {
      const response = await handleNoteRead(request({ path }), make(), TEAM);
      assert.deepEqual([response.status, await response.json()], [503, { error: "unavailable" }], `${make.name} ${path}`);
    }
    for (const batchReads of [false, true]) {
      resetBatchCounts();
      const batch = await (await handleNoteReadMany(manyRequest({ paths: [PLAN, "2-areas/private.md"] }), { ...make(), batchReads }, TEAM)).json();
      assert.deepEqual(batch.results.map((r) => r.code), ["STORAGE_UNSAFE", "STORAGE_UNSAFE"], `${make.name} ${batchReads}`);
    }
  }
});

// Sabotage: the `noteAt` line dropped from `present` → the held-back note is 503 and the missing one 404.
test("storage failing after the row was found tells no held-back note from a missing one", async () => {
  // As the id layer answers: storage is asked only for a path that has a row.
  const HELD = "2-areas/private.md";
  const make = () => {
    const store = handlerStore(null);
    const view = store.oneRead(store);
    const noteAt = async (path) => (path === HELD ? await view.noteAt(path) : null);
    store.oneRead = () => ({ ...view, noteAt, existsMetadata: async (path) => { if ((await noteAt(path)) !== null) throw new Error("storage is down"); return false; } });
    return store;
  };
  for (const path of [HELD, "2-areas/nobody.md"]) {
    const response = await handleNoteRead(request({ path }), make(), TEAM);
    assert.deepEqual([response.status, await response.json()], [404, { error: "not_found" }], path);
  }
});

test("an old address whose ledger cannot be read is unavailable, never missing", async () => {
  const store = handlerStore(null);
  const view = store.oneRead(store);
  store.oneRead = () => ({ ...view, noteAt: async () => null, get: async () => { throw new Error("down"); } });
  const response = await handleNoteRead(request({ path: PLAN }), store, TEAM);
  assert.deepEqual([response.status, await response.json()], [503, { error: "unavailable" }]);
});

// Sabotage (2026-11-17): without the `miss` check in `handleNoteRead`, this throws reading `markdown.text`.
test("a row gone between the lookup and the object's read is not found, not an error", async () => {
  const response = await handleNoteRead(request({ path: PLAN }), handlerStore({ miss: true }), TEAM);
  assert.deepEqual([response.status, await response.json()], [404, { error: "not_found" }]);
});

test("a password-encrypted note is its ciphertext, read-only", async () => {
  const text = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  const store = handlerStore({ served: true, markdown: { etag: "raw", size: text.length, text }, collaboration: null });
  const response = await handleNoteRead(request({ path: PLAN }), store, TEAM);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual([body.text, body.etag, body.readOnly, body.encrypted], [text, "raw", true, true]);
});

test("a workspace whose notes are not in its object yet is read from its own store, its object never asked", async () => {
  for (const home of ["bucket", "dual"]) {
    let asked = false;
    const store = handlerStore({ served: true, markdown: { etag: "raw", size: 1, text: "x" }, collaboration: null }, home);
    const view = store.oneRead(store);
    store.oneRead = () => ({ ...view, readInObject: async () => { asked = true; return null; } });
    const response = await handleNoteRead(request({ path: PLAN }), store, TEAM);
    assert.deepEqual([response.status, await response.json()], [404, { error: "not_found" }], home);
    assert.equal(asked, false, home);
  }
});

// The object's one call leaves a Tex note (`readInObject` answers `null`): its text is behind the store's own routing.
test("a note of Tex's is read from the store that holds it, opened, peeked at or in a batch", async () => {
  const text = "# Likes tea\n";
  const texStore = () => {
    const store = handlerStore(null);
    const get = store.get;
    store.get = async (key) => (key === PLAN ? { key, etag: "tex-1", size: text.length, text: async () => text } : await get(key));
    store.existsMetadata = async (key) => key === PLAN;
    const view = store.oneRead(store);
    store.oneRead = (outer) => ({ ...view, get: outer.get, existsMetadata: outer.existsMetadata, noteIdAt: async () => "x" });
    return store;
  };
  for (const peek of [undefined, true]) {
    const response = await handleNoteRead(request({ path: PLAN, ...(peek ? { peek } : {}) }), texStore(), TEAM);
    const body = await response.json();
    assert.deepEqual([response.status, body.text, body.etag, body.noteId, body.visibility], [200, text, "tex-1", "x", "team"]);
  }
  resetBatchCounts();
  const batch = await (await handleNoteReadMany(manyRequest({ paths: [PLAN, "2-areas/private.md"] }), texStore(), TEAM)).json();
  assert.deepEqual(batch.results.map((r) => [r.path, r.note?.text ?? r.code]), [[PLAN, text], ["2-areas/private.md", "FILE_NOT_FOUND"]]);
});

test("a file too large to hold is said to be, never read", async () => {
  const store = handlerStore(null);
  const get = store.get;
  store.get = async (key) => (key === PLAN ? { key, etag: "e", size: STORED_READ_BYTES + 1, text: async () => assert.fail("read") } : await get(key));
  store.existsMetadata = async () => true;
  const view = store.oneRead(store);
  store.oneRead = (outer) => ({ ...view, get: outer.get, existsMetadata: outer.existsMetadata });
  const response = await handleNoteRead(request({ path: PLAN }), store, TEAM);
  assert.deepEqual([response.status, await response.json()], [413, { error: "too_large" }]);
});

test("a session without read access is refused before anything is looked up", async () => {
  const store = handlerStore({ served: true, markdown: { etag: "raw", size: 1, text: "x" }, collaboration: null });
  const response = await handleNoteRead(request({ path: PLAN }), store, { scope: "team", scopes: [], grantedGroups: new Set() });
  assert.equal(response.status, 403);
});

test("the gateway judges the reader itself: a note its rules hold back is never asked of the object", async () => {
  let asked = false;
  const store = handlerStore({ served: true, markdown: { etag: "raw", size: 6, text: "secret" }, collaboration: null });
  const view = store.oneRead(store);
  store.oneRead = () => ({ ...view, readInObject: async () => { asked = true; return { served: true, markdown: { etag: "raw", size: 6, text: "secret" }, collaboration: null }; } });
  const response = await handleNoteRead(request({ path: "2-areas/private.md" }), store, TEAM);
  assert.deepEqual([response.status, await response.json()], [404, { error: "not_found" }]);
  assert.equal(asked, false, "the object was asked for a note this reader may not see");
});

/**
 * The workspace's bucket, as far as these cases reach it: the backup copies and the activity log written behind a
 * save. An in-memory S3 that keeps what is put, so a save's bookkeeping runs as it does in production.
 */
function withBucket(run) {
  return async () => {
    const real = globalThis.fetch;
    const kept = new Map();
    globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (!url.hostname.endsWith("example-fileops.test")) return await real(input, init);
      const key = url.pathname;
      if (request.method === "PUT") {
        kept.set(key, new Uint8Array(await request.arrayBuffer()));
        return new Response(null, { status: 200, headers: { etag: `"${kept.size}"` } });
      }
      if (request.method === "DELETE") {
        kept.delete(key);
        return new Response(null, { status: 204 });
      }
      if (!kept.has(key)) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      return new Response(request.method === "HEAD" ? null : kept.get(key), { status: 200, headers: { etag: `"${kept.size}"`, "content-length": String(kept.get(key).byteLength) } });
    };
    try {
      await run();
    } finally {
      globalThis.fetch = real;
    }
  };
}

// The editor's live session on the same note (`live/collaborationRoute.js`, `live/collaborationInObject.js`): its read
// and its typing are run by the object's engine, one call each, so nothing edits the history from outside the object.
//
// Sabotage, confirmed: `commitLiveUpdate` going straight to the engine fails "typing is committed inside the object"
// (no `ws.collab.commit`, and the gateway reads the history key by key).
test("typing is committed inside the object, and the next open reads it", { skip }, withBucket(async () => {
  const w = await world();
  const live = async (body) => {
    const response = await post(w, `/@${SLUG}/collaboration`, body);
    return { status: response.status, body: await response.json() };
  };
  const first = await live({ path: "todo.md" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(typeof first.body.update, "string", "the editor's read carries the snapshot it merges from");
  assert.ok(w.ns.ops.includes("ws.collab.read"));

  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(first.body.update, "base64"));
  const before = Y.encodeStateVector(doc);
  doc.getText("note").insert(doc.getText("note").length, "Call the bank.\n");
  const update = Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64");

  w.ns.ops.length = 0;
  const committed = await live({ path: "todo.md", documentId: first.body.documentId, update });
  assert.equal(committed.status, 200, JSON.stringify(committed.body));
  assert.equal(committed.body.text, "# Todo\n\nBuy milk.\nCall the bank.\n");
  assert.ok(w.ns.ops.includes("ws.collab.commit"), `the object did not commit it: ${w.ns.ops.join(", ")}`);
  assert.ok(!w.ns.ops.includes("put"), `the gateway wrote the history itself: ${w.ns.ops.join(", ")}`);

  const opened = await (await open(w, "todo.md")).json();
  assert.equal(opened.text, "# Todo\n\nBuy milk.\nCall the bank.\n");
  assert.equal(opened.etag, committed.body.etag);
}));

test("the editor's whole-text replacement keeps its merge inside the object", { skip }, withBucket(async () => {
  const w = await world();
  const first = await (await post(w, `/@${SLUG}/collaboration`, { path: "todo.md" })).json();
  w.ns.ops.length = 0;
  const response = await post(w, `/@${SLUG}/collaboration`, { path: "todo.md", replacement: { expectedEtag: first.etag, text: "# Todo\n\nBuy oat milk.\n" } });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.text, "# Todo\n\nBuy oat milk.\n");
  assert.ok(w.ns.ops.includes("ws.collab.replace"), w.ns.ops.join(", "));

  // Typed on a phone against the first version while that save landed: merged, never refused as an agent's would be.
  // Sabotage, confirmed: `onlyCurrent: false` dropped from `replaceLiveText` fails here with 409.
  const stale = await post(w, `/@${SLUG}/collaboration`, { path: "todo.md", replacement: { expectedEtag: first.etag, text: "# Todo\n\nBuy milk.\n\nAnd bread.\n" } });
  const merged = await stale.json();
  assert.equal(stale.status, 200, JSON.stringify(merged));
  assert.equal(merged.text, "# Todo\n\nBuy oat milk.\n\nAnd bread.\n");
}));

// `POST /files/read-many` (`live/noteReadManyRoute.js`): the app's offline copy and batch reads, read in the object so
// no body crosses Convex (Convex overage cut, PR 1, 2026-12-02). Each path is judged exactly as one open is.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `canSee` dropped from `readOneInObject` → "in a batch, the gateway judges each reader itself…" fails. The
//     front-door case still passes then, because the object's own lookup holds the note back too, as for one open.
//  2. `start: plain ? false : start` replaced by `start: true` → "a batch reads the words and starts nothing" fails.
const readMany = (w, body, prefix = `/@${SLUG}`) => post(w, `${prefix}${NOTE_READ_MANY_PATH}`, body);

test("a batch reads the words and starts nothing", { skip }, async () => {
  const w = await world();
  w.ns.ops.length = 0;
  const response = await readMany(w, { paths: ["todo.md", "areas/daniel-2.md"] });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(body.results.map((r) => [r.path, r.outcome]), [["todo.md", "read"], ["areas/daniel-2.md", "read"]]);
  const todo = body.results[0].note;
  assert.equal(todo.text, "# Todo\n\nBuy milk.\n");
  assert.doesNotMatch(todo.etag, /^c2\./, "a copy is not an open: no editing history started");
  assert.equal(todo.documentId, undefined);
  assert.deepEqual([todo.visibility, todo.readOnly, todo.encrypted], ["team", false, false]);
  assert.ok(!w.ns.ops.includes("get"), `the gateway read storage itself: ${w.ns.ops.join(", ")}`);
  // A note already edited together comes back as its history's text and version, as `files.readNotes` answers it.
  await open(w, "todo.md");
  const again = (await (await readMany(w, { paths: ["todo.md"] })).json()).results[0].note;
  assert.match(again.etag, /^c2\./);
  assert.equal(typeof again.rawEtag, "string");
  // `plain` is the Markdown as stored, never the history.
  const plain = (await (await readMany(w, { paths: ["todo.md"], plain: true })).json()).results[0].note;
  assert.doesNotMatch(plain.etag, /^c2\./);
  assert.equal(plain.documentId, undefined);
});

test("a held-back note in a batch answers as a missing one, and its words are never read", { skip }, async () => {
  const w = await world();
  w.object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "member", groups: [], at: 1 }]);
  w.ns.ops.length = 0;
  const response = await readMany(w, { paths: ["todo.md", "areas/secret.md", "areas/nobody.md"] });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(body.results, [
    body.results[0],
    { path: "areas/secret.md", ...MISSING },
    { path: "areas/nobody.md", ...MISSING },
  ]);
  assert.equal(body.results[0].outcome, "read");
  assert.equal(w.ns.ops.filter((op) => op === "ws.collab.read").length, 1, `only the note this reader may see was read: ${w.ns.ops.join(", ")}`);
  assert.ok(!JSON.stringify(body).includes("Not for members"));
});

test("a batch says which files are not there, path by path, and refuses what it does not take", { skip }, async () => {
  const w = await world();
  w.ns.ops.length = 0;
  const response = await readMany(w, { paths: ["areas/photo.png", "areas/notes.pdf"] });
  assert.deepEqual((await response.json()).results, [
    { path: "areas/photo.png", ...MISSING },
    { path: "areas/notes.pdf", ...MISSING },
  ]);
  assert.ok(!w.ns.ops.includes("ws.collab.read"), w.ns.ops.join(", "));
  const tooMany = Array.from({ length: READ_MANY_PATHS + 1 }, (_, i) => `n${i}.md`);
  for (const body of [{ paths: tooMany }, { paths: [] }, { paths: "todo.md" }, { paths: [".context/collaboration/v1/heads/x.json"] }, { paths: ["todo.md"], text: "x" }, { paths: ["todo.md"], plain: "yes" }]) {
    assert.equal((await readMany(w, body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
});

test("a batch a workspace's object cannot answer is read from its own store, its object never asked", async () => {
  for (const home of ["bucket", "dual"]) {
    let asked = false;
    const store = handlerStore({ served: true, markdown: { etag: "raw", size: 1, text: "x" }, collaboration: null }, home);
    const view = store.oneRead(store);
    store.oneRead = () => ({ ...view, readInObject: async () => { asked = true; return null; } });
    const response = await handleNoteReadMany(manyRequest({ paths: [PLAN] }), store, TEAM);
    assert.deepEqual([response.status, await response.json()], [200, { results: [{ path: PLAN, ...MISSING }] }], home);
    assert.equal(asked, false, home);
  }
  const store = handlerStore({ served: true, markdown: { etag: "raw", size: 1, text: "x" }, collaboration: null });
  const refused = await handleNoteReadMany(manyRequest({ paths: [PLAN] }), store, { scope: "team", scopes: [], grantedGroups: new Set() });
  assert.equal(refused.status, 403, "no read access, nothing looked up");
});

test("in a batch, a note the engine cannot finish is that note's error; a plain read answers its Markdown", async () => {
  const store = handlerStore({ served: true, markdown: { etag: "raw", size: 3, text: "old" }, error: { code: "DEPENDENCY_PENDING", message: "waiting" } });
  const busy = await (await handleNoteReadMany(manyRequest({ paths: [PLAN] }), store, TEAM)).json();
  assert.deepEqual(busy.results.map((r) => [r.outcome, r.code]), [["error", "STORAGE_UNSAFE"]]);
  const plain = await (await handleNoteReadMany(manyRequest({ paths: [PLAN], plain: true }), store, TEAM)).json();
  assert.deepEqual([plain.results[0].outcome, plain.results[0].note.text, plain.results[0].note.etag], ["read", "old", "raw"]);
});

test("in a batch, the gateway judges each reader itself: a note its rules hold back is never asked of the object", async () => {
  const asked = [];
  const store = handlerStore(null);
  const view = store.oneRead(store);
  store.oneRead = () => ({ ...view, readInObject: async (path) => { asked.push(path); return { served: true, markdown: { etag: "raw", size: 1, text: "x" }, collaboration: null }; } });
  const response = await handleNoteReadMany(manyRequest({ paths: [PLAN, "2-areas/private.md"] }), store, TEAM);
  const body = await response.json();
  assert.deepEqual(body.results.map((r) => [r.path, r.outcome]), [[PLAN, "read"], ["2-areas/private.md", "error"]]);
  assert.deepEqual(asked, [PLAN], "the object was asked for a note this reader may not see");
});

// Architect's conditions (2026-12-02): held back and missing answer alike and cost alike, decided only after the
// gateway's own `canSee`; a Tex note and a normal note in the same batch; a byte budget and a per-grant rate.
test("held back, missing, a Tex note and a normal note in one batch: the held-back and missing answer and cost alike", { skip }, async () => {
  const w = await world();
  w.object.store.rows.put([{ id: "f-tex", path: "tex/memory.md", kind: "file", at: 5, storageKey: "tex/person/0199a000-0000-7000-8000-000000000009.md", noteId: "0199a000-0000-7000-8000-000000000009", etag: "e-tex" }]);
  w.object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "member", groups: [], at: 1 }]);
  resetBatchCounts();
  const mixed = await (await readMany(w, { paths: ["todo.md", "areas/secret.md", "areas/nobody.md", "tex/memory.md"] })).json();
  assert.deepEqual(mixed.results.map((r) => [r.path, r.outcome]), [["todo.md", "read"], ["areas/secret.md", "error"], ["areas/nobody.md", "error"], ["tex/memory.md", "error"]]);
  // The same calls to the object for a held-back note as for a missing one, so neither answer nor cost tells them apart.
  const opsFor = async (path) => {
    w.ns.ops.length = 0;
    const body = await (await readMany(w, { paths: [path] })).json();
    return { body: body.results.map((r) => r.outcome), ops: [...w.ns.ops] };
  };
  const hidden = await opsFor("areas/secret.md");
  const missing = await opsFor("areas/nobody.md");
  assert.deepEqual(hidden.body, missing.body);
  assert.deepEqual(hidden.ops, missing.ops, "a held-back note costs what a missing one costs");
  assert.ok(!hidden.ops.includes("ws.collab.read"), "the held-back note's words were asked for");
});

test("a batch past its byte budget hands the rest back deferred, always sending the first note", async () => {
  const big = "x".repeat(READ_MANY_BYTES - 10);
  const store = handlerStore({ served: true, markdown: { etag: "raw", size: big.length, text: big }, collaboration: null });
  resetBatchCounts();
  const body = await (await handleNoteReadMany(manyRequest({ paths: ["1-projects/a.md", "1-projects/b.md", "1-projects/c.md"] }), store, TEAM)).json();
  assert.deepEqual(body.results.map((r) => r.outcome), ["read", "deferred", "deferred"]);
});

test("a grant asking too many batches in a minute is told to wait", () => {
  resetBatchCounts();
  for (let i = 0; i < READ_MANY_PER_MINUTE; i += 1) assert.equal(takeBatch("g1", 1_000), true);
  assert.equal(takeBatch("g1", 1_000), false, "one over the minute's count");
  assert.equal(takeBatch("g2", 1_000), true, "another grant counts its own");
  assert.equal(takeBatch("g1", 61_000), true, "a new minute");
  resetBatchCounts();
});

/**
 * The gateway ran out of memory on batches of long notes (2026-12-05, `projects/context-mcp-memory`): it holds about
 * three times an answer's words while building it, so 8 MB answers held about 26 MB each and four at once went past the
 * isolate's 128 MB. An answer now carries at most 2 MB of words, and one isolate builds at most two at once.
 * Sabotage record (temporary local edit, reverted): `READ_MANY_BYTES` put back to 8 MB; the 2 MB budget check fails. The in-flight cap removed (`building.run` bypassed); the "at once" check fails at 4.
 */
test("a batch of long notes answers at most 2 MB of words, past the first note", async () => {
  const long = "- 2026-12-05 a fake mail line with some words in it.\n".repeat(2_700);
  const store = handlerStore({ served: true, markdown: { etag: "raw", size: long.length, text: long }, collaboration: null });
  resetBatchCounts();
  const paths = Array.from({ length: 50 }, (_, i) => `1-projects/mail-${i}.md`);
  const body = await (await handleNoteReadMany(manyRequest({ paths }), store, TEAM)).json();
  const words = body.results.filter((r) => r.outcome === "read").reduce((sum, r) => sum + r.note.text.length, 0);
  assert.ok(READ_MANY_BYTES <= 2 * 1024 * 1024, "the budget is 2 MB at most");
  assert.ok(words <= READ_MANY_BYTES + long.length, `an answer carried ${words} words`);
  assert.ok(body.results.some((r) => r.outcome === "deferred"), "the rest is handed back to ask again");
});

test("one isolate builds at most two batches at once; the rest wait their turn and are still answered", async () => {
  let reading = 0;
  let most = 0;
  const store = handlerStore(null);
  store.oneRead = (self) => ({
    noteAt: async () => ({ key: "notes/x.md", etag: "e", noteId: "x" }),
    readInObject: async () => {
      reading += 1;
      most = Math.max(most, reading);
      await new Promise((resolve) => setTimeout(resolve, 15));
      reading -= 1;
      return { served: true, markdown: { etag: "raw", size: 5, text: "words" }, collaboration: null };
    },
    get: self.get,
  });
  resetBatchCounts();
  const batches = Array.from({ length: 4 }, (_, n) => handleNoteReadMany(manyRequest({ paths: [`1-projects/a-${n}.md`] }), store, TEAM));
  const answers = await Promise.all(batches);
  assert.deepEqual(answers.map((a) => a.status), [200, 200, 200, 200]);
  assert.ok(most <= READ_MANY_IN_FLIGHT, `${most} batches were read at once`);
  assert.deepEqual(readManyInFlight(), { running: 0, waiting: 0 });
});

// Gateway object overload (2026-12-09, `projects/gateway-do-overload`): with `CONTEXT_BATCH_READS` on for the
// workspace, a batch is one lookup and one read in its object, whatever its size, and answers exactly as path by path.
test("with batched reads on, a batch is one lookup and one read in the object, and answers as path by path", { skip }, async () => {
  const paths = ["todo.md", "areas/daniel-2.md", "areas/nobody.md", "areas/photo.png"];
  const plainAnswer = async (w) => {
    resetBatchCounts();
    w.ns.ops.length = 0;
    const response = await readMany(w, { paths });
    assert.equal(response.status, 200);
    return { body: await response.json(), ops: [...w.ns.ops] };
  };
  const before = await plainAnswer(await world());
  const after = await plainAnswer(await world({ batchReads: `@${SLUG}` }));
  assert.deepEqual(after.body, before.body, "the same answer either way");
  assert.ok(before.ops.filter((op) => op === "ws.collab.read").length >= 2, before.ops.join(", "));
  assert.equal(after.ops.filter((op) => op === "ws.collab.read").length, 0, after.ops.join(", "));
  assert.equal(after.ops.filter((op) => op === "ws.collab.readMany").length, 1, after.ops.join(", "));
  const lookups = (ops) => ops.filter((op) => /lookup/i.test(op)).length;
  assert.ok(lookups(after.ops) <= 1, `one lookup for the batch: ${after.ops.join(", ")}`);
  assert.ok(after.ops.length < before.ops.length, `${after.ops.length} calls, path by path ${before.ops.length}`);
  // Already edited together: the history's text and version, as path by path.
  const w = await world({ batchReads: "on" });
  await open(w, "todo.md");
  resetBatchCounts();
  const again = (await (await readMany(w, { paths: ["todo.md"] })).json()).results[0].note;
  assert.match(again.etag, /^c2\./);
  assert.equal(typeof again.rawEtag, "string");
});

test("with batched reads on, a held-back note answers and costs as a missing one, and its words are never read", { skip }, async () => {
  const w = await world({ batchReads: `@${SLUG}` });
  w.object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "member", groups: [], at: 1 }]);
  const opsFor = async (batch) => {
    resetBatchCounts();
    w.ns.ops.length = 0;
    const body = await (await readMany(w, { paths: batch })).json();
    return { body, ops: [...w.ns.ops] };
  };
  const mixed = await opsFor(["todo.md", "areas/secret.md"]);
  assert.deepEqual(mixed.body.results.map((r) => [r.path, r.outcome]), [["todo.md", "read"], ["areas/secret.md", "error"]]);
  assert.ok(!JSON.stringify(mixed.body).includes("Not for members"));
  const hidden = await opsFor(["todo.md", "areas/secret.md"]);
  const missing = await opsFor(["todo.md", "areas/nobody.md"]);
  assert.deepEqual(hidden.ops, missing.ops, "a held-back note costs what a missing one costs");
  const alone = await opsFor(["areas/secret.md"]);
  assert.ok(!alone.ops.includes("ws.collab.readMany"), `the held-back note's words were asked for: ${alone.ops.join(", ")}`);
});

test("the object's batch read stops at its byte budget, always reading the first note, and refuses what it does not take", { skip }, async () => {
  const w = await world();
  const store = w.object.store;
  const answer = await serveCollabReadMany(store, { paths: ["todo.md", "areas/daniel-2.md", "areas/nobody.md"], budget: 1 });
  assert.equal(answer.served, true);
  assert.deepEqual(answer.answers.map((a) => [a.path, a.served, a.reason ?? null]), [["todo.md", true, null], ["areas/daniel-2.md", false, "deferred"], ["areas/nobody.md", false, "deferred"]]);
  const whole = await serveCollabReadMany(store, { paths: ["todo.md", "areas/nobody.md"] });
  assert.deepEqual(whole.answers.map((a) => [a.path, a.served, a.reason ?? null]), [["todo.md", true, null], ["areas/nobody.md", false, "absent"]]);
  for (const fields of [{}, { paths: [] }, { paths: [1] }, { paths: Array.from({ length: 51 }, (_, i) => `n${i}.md`) }]) {
    assert.deepEqual(await serveCollabReadMany(store, fields), { served: false, reason: "bad_call" });
  }
});

test("batched reads are off unless the deployment names the workspace or says on", () => {
  const alice = { workspaceSlug: "alice" };
  assert.equal(batchReadsOn({}, alice), false);
  assert.equal(batchReadsOn({ CONTEXT_BATCH_READS: "off" }, alice), false);
  assert.equal(batchReadsOn({ CONTEXT_BATCH_READS: "@supa" }, alice), false);
  assert.equal(batchReadsOn({ CONTEXT_BATCH_READS: "@supa, @alice" }, alice), true);
  assert.equal(batchReadsOn({ CONTEXT_BATCH_READS: "on" }, alice), true);
  assert.equal(batchReadsOn({ CONTEXT_BATCH_READS: "@alice" }, {}), false);
});

// Sabotage, confirmed (applied, run, failing, reverted): `canSee` dropped from `readBatchInOneCall` → this fails. The
// whole-worker case above still passes then, because the object's own lookup holds the note back too.
test("with batched reads on, the gateway judges each reader itself; an engine error is that note's, a plain read its Markdown", async () => {
  const asked = [];
  const store = handlerStore(null);
  store.batchReads = true;
  const view = store.oneRead(store);
  const one = { served: true, markdown: { etag: "raw", size: 3, text: "old" }, error: { code: "DEPENDENCY_PENDING", message: "waiting" } };
  store.oneRead = () => ({ ...view, readInObject: async () => assert.fail("path by path"), readManyInObject: async ({ paths }) => { asked.push(...paths); return new Map(paths.map((path) => [path, one])); } });
  resetBatchCounts();
  const body = await (await handleNoteReadMany(manyRequest({ paths: [PLAN, "2-areas/private.md"] }), store, TEAM)).json();
  assert.deepEqual(body.results.map((r) => [r.path, r.outcome, r.code ?? null]), [[PLAN, "error", "STORAGE_UNSAFE"], ["2-areas/private.md", "error", "FILE_NOT_FOUND"]]);
  assert.deepEqual(asked, [PLAN], "the object was asked for a note this reader may not see");
  const plain = await (await handleNoteReadMany(manyRequest({ paths: [PLAN], plain: true }), store, TEAM)).json();
  assert.deepEqual([plain.results[0].outcome, plain.results[0].note.text], ["read", "old"]);
  // An object that does not take the batch: path by path, as before.
  const fallback = handlerStore({ served: true, markdown: { etag: "raw", size: 1, text: "x" }, collaboration: null });
  fallback.batchReads = true;
  const fallbackView = fallback.oneRead(fallback);
  fallback.oneRead = () => ({ ...fallbackView, readManyInObject: async () => null });
  const read = await (await handleNoteReadMany(manyRequest({ paths: [PLAN] }), fallback, TEAM)).json();
  assert.deepEqual(read.results.map((r) => r.outcome), ["read"]);
});
