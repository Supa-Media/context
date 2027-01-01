// A link's new note, sent again (SUPA-416). The app keeps the press on the device and sends it until it is
// answered, so a save that landed with its answer lost arrives twice. These cases send what the app sends through
// the gateway's `/files/write` into a real workspace object store.
//
// Sabotage, confirmed: with `pressedAt` ignored by the route (so judged by name, as before), the "after the note was
// renamed", "deleted" and "erased" cases fail; with the marker not written in `linkedCreate.js`, "erased" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { createWorkerCtx } from "./workerCtx.mjs";

import { CONFLICT_MESSAGES, NOTE_WRITE_PATH } from "../src/live/noteWriteRoute.js";
import { linkedNoteId, isNoteId } from "../src/store/noteIdKeys.js";
import { serveCreateLinked, MARKER_RETENTION_MS, linkedCreateLedger } from "../src/workspaceStore/linkedCreate.js";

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
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "projects", visibility: "team" }, { prefix: "tex", visibility: "team" }], notes: [{ path: "todo.md", visibility: "team" }, { path: "areas/secret.md", visibility: "private" }] };
const PWID = "pAlice";
const USER = "uAlice";
const SLUG = "alice";

function answerFor(workspaceId, notesHome = "object") {
  return {
    binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-fileops.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome, notesBackfilledAt: 1, status: "active" },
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
async function world({ notesHome = "object", flags = [], rows = [], notes = {} } = {}) {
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
    { grantId: "gAlice", clientId: "context_console", clientName: "Context", workspaceId: PWID, scopes: ["context:read", "context:write"], tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
    { grantId: "gClaude", clientId: "claude", clientName: "Claude", workspaceId: PWID, scopes: ["context:read", "context:write"], tokenHash: await sha256Hex(aiToken), refreshHash: await sha256Hex(`${aiToken}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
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
      // A listing (ListObjectsV2), for the records kept beside the notes (`.context/`), path-style: `/<bucket>/<key>`.
      if (request.method === "GET" && url.searchParams.get("list-type") === "2") {
        const bucketRoot = `/${key.split("/")[1]}/`;
        const prefix = url.searchParams.get("prefix") ?? "";
        const listed = [...kept.keys()].filter((each) => each.startsWith(bucketRoot + prefix)).map((each) => `<Contents><Key>${each.slice(bucketRoot.length)}</Key><Size>${kept.get(each).byteLength}</Size><ETag>"1"</ETag></Contents>`);
        return new Response(`<ListBucketResult>${listed.join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`, { status: 200 });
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
const save = async (w, fields, token) => answer(await send(w, `/@${SLUG}${NOTE_WRITE_PATH}`, { workspaceId: PWID, ...fields }, token));
const stored = async (w, key) => {
  const row = await w.object.store.objects.get(key);
  return row?.body === undefined ? null : typeof row.body === "string" ? row.body : new TextDecoder().decode(row.body);
};

const PRESS = 1_790_000_000_000;
const LINKED = { path: "areas/plan.md", text: "# plan\n\n", pressedAt: PRESS };
const REPEAT = { status: 409, body: { error: "linked_repeat", code: "LINKED_REPEAT" } };

const liveAt = (w, path) => w.object.store.sql.exec("SELECT id, note_id, path FROM ws_rows WHERE path = ? AND gone = 0", path).toArray();
const noteFiles = (w) => Number(w.object.store.sql.exec("SELECT COUNT(*) AS n FROM ws_rows WHERE gone = 0 AND kind = 'file'").toArray()[0].n);
const idOf = (fields = LINKED) => linkedNoteId({ actor: USER, workspace: PWID, path: fields.path, pressTime: fields.pressedAt });
const rename = (w, to) => {
  const [{ id }] = liveAt(w, "areas/plan.md");
  w.object.store.rows.originate({ id, fields: { path: to } }, Date.now());
};
const trash = (w) => workspaceClient(w.env, PWID).write.trash({ path: "areas/plan.md", scope: "private", groups: [], audience: "member", userId: USER });

test("a link's note is made once, under the id its press names", { skip }, withBucket(async () => {
  const w = await world();
  const first = await save(w, LINKED);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.kind, "written");
  const [row] = liveAt(w, "areas/plan.md");
  assert.equal(row.note_id, await idOf());
  assert.ok(isNoteId(row.note_id));
  assert.equal(await stored(w, `notes/${row.note_id}.md`), LINKED.text);
}));

for (const [what, act] of [
  ["left where it was", () => {}],
  ["renamed", (w) => rename(w, "areas/other-plan.md")],
  ["moved to another folder", (w) => rename(w, "projects/plan.md")],
  ["deleted", trash],
  ["erased for good", (w) => w.object.store.sql.exec("DELETE FROM ws_rows WHERE path = 'areas/plan.md'")],
]) {
  test(`the same press sent again, after the note was ${what}, does not make it again`, { skip }, withBucket(async () => {
    const w = await world();
    assert.equal((await save(w, LINKED)).status, 200);
    await act(w);
    const before = noteFiles(w);
    assert.deepEqual(await save(w, LINKED), REPEAT);
    assert.equal(noteFiles(w), before);
  }));
}

test("a repeat says the same whatever text it carries, and another press at a taken name is the ordinary conflict", { skip }, withBucket(async () => {
  const w = await world();
  const first = await save(w, LINKED);
  assert.deepEqual(await save(w, { ...LINKED, text: "# plan\n\ntyped\n" }), REPEAT);
  const other = await save(w, { ...LINKED, pressedAt: PRESS + 1 });
  assert.equal(other.status, 409);
  assert.deepEqual([other.body.code, other.body.message, other.body.currentEtag], ["CONFLICT", CONFLICT_MESSAGES.exists, first.body.etag]);
  // The note another press holds keeps its text.
  assert.equal(await stored(w, `notes/${await idOf()}.md`), LINKED.text);
}));

test("a press after the first note was deleted makes a new note (Keep mine)", { skip }, withBucket(async () => {
  const w = await world();
  await save(w, LINKED);
  await trash(w);
  const again = await save(w, { ...LINKED, text: "# plan\n\nmine\n", pressedAt: PRESS + 5000 });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(liveAt(w, "areas/plan.md").length, 1);
}));

test("text stored with no note is finished as one note, never reported made", { skip }, withBucket(async () => {
  const w = await world();
  await w.object.store.objects.put(`notes/${await idOf()}.md`, LINKED.text);
  const sent = await save(w, LINKED);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(liveAt(w, "areas/plan.md").length, 1);
}));

test("finished from an earlier send's text, a send with typed words is a conflict and the stored text stays", { skip }, withBucket(async () => {
  const w = await world();
  await w.object.store.objects.put(`notes/${await idOf()}.md`, LINKED.text);
  const sent = await save(w, { ...LINKED, text: "# plan\n\ntyped\n" });
  assert.equal(sent.body.code, "CONFLICT", JSON.stringify(sent.body));
  assert.equal(liveAt(w, "areas/plan.md").length, 1);
  assert.equal(await stored(w, `notes/${await idOf()}.md`), LINKED.text);
}));

test("two sends at once make one note", { skip }, withBucket(async () => {
  const w = await world();
  const both = await Promise.all([save(w, LINKED), save(w, LINKED)]);
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409], JSON.stringify(both.map((one) => one.body)));
  assert.equal(liveAt(w, "areas/plan.md").length, 1);
}));

test("a row that does not commit leaves no marker, so the next send finishes the note", { skip }, withBucket(async () => {
  const w = await world();
  const real = w.object.store.mirror.enqueue;
  w.object.store.transact = (run) => {
    w.object.store.sql.exec("SAVEPOINT linked");
    try {
      const result = run();
      w.object.store.sql.exec("RELEASE linked");
      return result;
    } catch (error) {
      w.object.store.sql.exec("ROLLBACK TO linked");
      w.object.store.sql.exec("RELEASE linked");
      throw error;
    }
  };
  w.object.store.mirror.enqueue = () => {
    throw new Error("crashed before commit");
  };
  const first = await save(w, LINKED).catch(() => ({ status: 500 }));
  assert.notEqual(first.status, 200);
  assert.equal(linkedCreateLedger(w.object.store.sql).completed(await idOf()), false);
  assert.equal(liveAt(w, "areas/plan.md").length, 0);
  w.object.store.mirror.enqueue = real;
  assert.equal((await save(w, LINKED)).status, 200);
  assert.equal(liveAt(w, "areas/plan.md").length, 1);
}));

test("a press time that is no sensible number, or one sent with a version, is refused", { skip }, withBucket(async () => {
  const w = await world();
  for (const pressedAt of [-1, 1.5, "1", null, 2 ** 48]) {
    assert.equal((await save(w, { ...LINKED, pressedAt })).status, 400, String(pressedAt));
  }
  assert.equal((await save(w, { ...LINKED, expectedEtag: "e" })).status, 400);
  assert.equal(liveAt(w, "areas/plan.md").length, 0);
}));

test("a workspace whose notes are not all in its object is told to retry, and nothing is written", { skip }, async () => {
  for (const home of ["bucket", "dual"]) {
    const w = await world();
    w.object.store.rows.setHome(home);
    const fields = { workspaceId: PWID, path: LINKED.path, identityPath: LINKED.path, actor: USER, pressedAt: PRESS, text: LINKED.text, tier: "team", at: 1 };
    assert.deepEqual(await serveCreateLinked(w.object.store, fields), { outcome: "retry", reason: "not_held" }, home);
    assert.equal(liveAt(w, LINKED.path).length, 0);
    assert.equal(await stored(w, `notes/${await idOf()}.md`), null);
  }
});

test("a marker is kept for thirty days, past the app's twenty-nine, then pruned", { skip }, withBucket(async () => {
  const w = await world();
  await save(w, LINKED);
  const ledger = linkedCreateLedger(w.object.store.sql);
  const id = await idOf();
  assert.ok(MARKER_RETENTION_MS > 29 * 86_400_000);
  ledger.prune(Date.now() + 29 * 86_400_000);
  assert.equal(ledger.completed(id), true);
  ledger.prune(Date.now() + MARKER_RETENTION_MS + 1);
  assert.equal(ledger.completed(id), false);
}));

test("a note for Tex's folder is never written to the workspace's own notes", { skip }, async () => {
  const w = await world();
  const fields = { workspaceId: PWID, path: "tex/plan.md", identityPath: "tex/plan.md", actor: USER, pressedAt: PRESS, text: "# plan\n\n", tier: "private", at: 1 };
  assert.deepEqual(await serveCreateLinked(w.object.store, fields), { outcome: "retry", reason: "tex" });
  assert.equal(await stored(w, `notes/${await idOf(fields)}.md`), null);
});

test("a link pressed in Tex's folder makes its note as an ordinary create does", { skip }, withBucket(async () => {
  const w = await world({ rows: [{ id: "d-tex", path: "tex", kind: "folder", at: 1 }] });
  const pressed = await save(w, { ...LINKED, path: "tex/plan.md" });
  assert.equal(pressed.status, 200, JSON.stringify(pressed.body));
  const again = await save(w, { ...LINKED, path: "tex/plan.md" });
  assert.equal(again.status, 409);
  assert.notEqual(again.body.code, "LINKED_RETRY");
}));

test("the object refuses a create it cannot attribute", { skip }, async () => {
  assert.deepEqual(await serveCreateLinked({}, { workspaceId: PWID, path: "a.md", identityPath: "a.md", pressedAt: PRESS, text: "", tier: "team", at: 1 }), { outcome: "retry", reason: "bad_call" });
});

// The brief's cases about what changes between two sends of one press.

test("a repeat after the note's name changed only in its case is the same plain answer", { skip }, withBucket(async () => {
  const w = await world();
  assert.equal((await save(w, LINKED)).status, 200);
  rename(w, "areas/Plan.md");
  const before = noteFiles(w);
  assert.deepEqual(await save(w, LINKED), REPEAT);
  assert.equal(noteFiles(w), before);
}));

test("a first send at a name that differs only in case from a note is still not made", { skip }, withBucket(async () => {
  const w = await world();
  const before = noteFiles(w);
  const sent = await save(w, { ...LINKED, path: "areas/Daniel-2.md" });
  assert.deepEqual([sent.status, sent.body.code], [409, "DESTINATION_EXISTS"]);
  assert.match(sent.body.message, /Use areas\/daniel-2\.md instead/);
  assert.equal(noteFiles(w), before);
}));

test("a repeat after a full recopy dropped the note's row is answered by the marker", { skip }, withBucket(async () => {
  const w = await world();
  assert.equal((await save(w, LINKED)).status, 200);
  // Confirmed by the control plane (no ownership held), then erased there: a later copy names no such row.
  w.object.store.sql.exec("UPDATE ws_rows SET own_at = 0, own_fields = NULL");
  w.object.store.rows.snapshot({ epoch: "recopy", last: true, rows: ROWS });
  assert.equal(liveAt(w, "areas/plan.md").length, 0);
  assert.equal(w.object.store.sql.exec("SELECT COUNT(*) AS n FROM ws_rows WHERE note_id = ?", await idOf()).toArray()[0].n, 0);
  assert.deepEqual(await save(w, LINKED), REPEAT);
  assert.equal(liveAt(w, "areas/plan.md").length, 0);
}));

test("access taken away between two sends: the second is refused before anything is said about the first", { skip }, withBucket(async () => {
  const w = await world();
  assert.equal((await save(w, LINKED)).status, 200);
  await workspaceClient(w.env, PWID).access.connections.put([
    { grantId: "gAlice", clientId: "context_console", clientName: "Context", workspaceId: PWID, scopes: ["context:read"], tokenHash: await sha256Hex(w.token), refreshHash: await sha256Hex(`${w.token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 2 },
  ]);
  const again = await save(w, LINKED);
  assert.equal(again.status, 403, JSON.stringify(again.body));
  assert.notEqual(again.body.code, "LINKED_REPEAT");
}));

test("a link's new note at another person's card path is refused as SEAT_READ_ONLY, and nothing is made", { skip }, withBucket(async () => {
  const w = await world();
  w.env.CONTEXT_DELEGATE_SEAT = "on";
  w.object.store.seatSetting = () => "on";
  w.object.store.areasRootNow = () => "areas";
  const card = '---\nkind: person\nholder: "@bob"\ndelegate: Rex\n---\n\n# Bob\n';
  const refused = await save(w, { path: "areas/people/bob.md", text: card, pressedAt: PRESS });
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "SEAT_READ_ONLY", JSON.stringify(refused.body));
  assert.match(refused.body.message, /only @bob may change it/);
  assert.equal(liveAt(w, "areas/people/bob.md").length, 0);
}));

test("a workspace that was deleted keeps no connection, so a waiting press makes nothing", { skip }, withBucket(async () => {
  const w = await world();
  await workspaceClient(w.env, PWID).access.connections.put([
    { grantId: "gAlice", clientId: "context_console", clientName: "Context", workspaceId: PWID, scopes: ["context:read", "context:write"], tokenHash: await sha256Hex(w.token), refreshHash: await sha256Hex(`${w.token}r`), expiresAt: Date.now() + 3_600_000, status: "revoked", at: 2 },
  ]);
  const sent = await save(w, LINKED);
  assert.equal(sent.status, 401, JSON.stringify(sent.body));
  assert.equal(liveAt(w, "areas/plan.md").length, 0);
}));

test("both routes name one note from the path as sent, whatever folder it was carried to", { skip }, withBucket(async () => {
  const w = await world();
  const fields = { workspaceId: PWID, identityPath: "inbox/plan.md", actor: USER, pressedAt: PRESS, text: LINKED.text, tier: "team", at: 1 };
  // The control plane's route carries `inbox/` to the folder doing that job; the gateway's writes the path as sent.
  const first = await serveCreateLinked(w.object.store, { ...fields, path: "areas/plan.md" });
  assert.equal(first.outcome, "created", JSON.stringify(first));
  assert.deepEqual(await serveCreateLinked(w.object.store, { ...fields, path: "inbox/plan.md" }), { outcome: "repeat" });
  assert.equal(liveAt(w, "inbox/plan.md").length, 0);
}));
