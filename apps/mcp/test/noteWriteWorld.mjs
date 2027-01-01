// The workspace the app's save tests run on (`noteWriteRoute.test.mjs`, `sheetWriteRoute.test.mjs`): the real gateway over the
// real object's code, with a bucket in memory. Fake values only.
import worker from "../src/index.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { grantFacts } from "../src/workspaceStore/grantFacts.js";
import { memberRowGrants } from "../src/workspaceStore/rowNames.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { NOTE_READ_PATH } from "../src/live/noteReadRoute.js";
import { NOTE_WRITE_PATH } from "../src/live/noteWriteRoute.js";
import { createWorkerCtx } from "./workerCtx.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
export const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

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
        const rows = workspaceRows(sql);
        const access = workspaceAccess(sql);
        const store = {
          sql,
          objects: texObjects(sql),
          rows,
          person: personRows(sql),
          access,
          members: workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows, grantFacts(sql), { log: () => {} }) }),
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
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "meetings", visibility: "team" }, { prefix: "areas", visibility: "team" }, { prefix: "projects", visibility: "team" }, { prefix: "organization", visibility: "team" }, { prefix: "leads", visibility: "@leads" }], notes: [{ path: "todo.md", visibility: "team" }, { path: "areas/secret.md", visibility: "private" }, { path: "left.csv", visibility: "team" }, { path: "left.md", visibility: "team" }] };
export const PWID = "pAlice";
export const USER = "uAlice";
export const SLUG = "alice";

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

export const ROWS = [
  { id: "d-areas", path: "areas", kind: "folder", at: 1 },
  { id: "f-todo", path: "todo.md", kind: "file", at: 2, storageKey: "notes/0199a000-0000-7000-8000-000000000001.md", noteId: "0199a000-0000-7000-8000-000000000001", etag: "e-todo" },
  { id: "f-daniel", path: "areas/daniel-2.md", kind: "file", at: 3, storageKey: "notes/0199a000-0000-7000-8000-000000000002.md", noteId: "0199a000-0000-7000-8000-000000000002", etag: "e-daniel" },
  { id: "f-secret", path: "areas/secret.md", kind: "file", at: 4, storageKey: "notes/0199a000-0000-7000-8000-000000000003.md", noteId: "0199a000-0000-7000-8000-000000000003", etag: "e-secret" },
];

/** Alice's personal workspace on its object: her session, her access, a sealed binding and her notes, all there. */
export async function world({ clientName = "Claude", aiGrant = "gClaude", notesHome = "object", flags = [], rows = [], notes = {}, scopes = ["context:read", "context:write"] } = {}) {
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
export function withBucket(run) {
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
        if (kept.slow) await new Promise((resolve) => setTimeout(resolve, kept.slow));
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
        const listed = [...kept.keys()].filter((each) => each.startsWith(bucketRoot + prefix)).map((each) => `<Contents><Key>${each.slice(bucketRoot.length)}</Key><Size>${kept.get(each).byteLength}</Size><ETag>${versions.get(each) ?? '"1"'}</ETag></Contents>`);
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

/** What a request leaves for after its answer is waited for, except where a test collects it: `w.behind = []`. */
export const send = async (w, address, body, token = w.token) => {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request(`https://gateway.test${address}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    w.env,
    ctx,
  );
  if (w.behind) w.behind.push(settle());
  else await settle();
  return response;
};

export const answer = async (response) => ({ status: response.status, body: await response.json() });
export const open = async (w, path) => answer(await send(w, `/@${SLUG}${NOTE_READ_PATH}`, { path }));
export const save = async (w, fields, token) => answer(await send(w, `/@${SLUG}${NOTE_WRITE_PATH}`, { workspaceId: PWID, ...fields }, token));
export const stored = async (w, key) => {
  const row = await w.object.store.objects.get(key);
  return row?.body === undefined ? null : typeof row.body === "string" ? row.body : new TextDecoder().decode(row.body);
};
export const TODO_KEY = "notes/0199a000-0000-7000-8000-000000000001.md";
export const SECRET_KEY = "notes/0199a000-0000-7000-8000-000000000003.md";
