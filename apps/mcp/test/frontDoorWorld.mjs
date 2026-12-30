/**
 * One person's workspace on its object behind the gateway's real front door (`src/index.js`): their session, a sealed
 * binding, the access rules and the notes all live there, and a request goes to `worker.fetch` with a bearer token.
 * Used by `fileOpsFrontDoor.test.mjs`, `fileOpsRename.test.mjs` and `botOwnFolderRoutes.test.mjs`.
 */
import worker from "../src/index.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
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
        const store = {
          sql,
          objects: texObjects(sql),
          rows: workspaceRows(sql),
          access: workspaceAccess(sql),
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
const TEAM_RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }], notes: [{ path: "todo.md", visibility: "team" }] };
const PWID = "pAlice";
const USER = "uAlice";
export const SLUG = "alice";

function answerFor(workspaceId, RULES, backfilled) {
  return {
    binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-fileops.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome: "object", ...(backfilled ? { notesBackfilledAt: 1 } : {}), status: "active" },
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
  { id: "f-todo", path: "todo.md", kind: "file", at: 2, storageKey: "notes/f-todo.md", noteId: "f-todo", etag: "e-todo" },
  { id: "f-daniel", path: "areas/daniel-2.md", kind: "file", at: 3, storageKey: "notes/f-daniel.md", noteId: "f-daniel", etag: "e-daniel" },
];

/** Her one grant's row, holding `token`: called again, the same grant with a new token in place of the old. */
export async function giveToken({ env, clientId, scopes = ["context:read", "context:write"] }, token) {
  await workspaceClient(env, PWID).access.connections.put([
    { grantId: "gAlice", clientId, clientName: "Context", workspaceId: PWID, scopes, tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
  ]);
}

/** Alice's personal workspace on its object: her session, her access, a sealed binding and her notes, all there. */
export async function frontDoorWorld({ rules: RULES = TEAM_RULES, rows = ROWS, clientId = "context-console", bodies = [], flags = [], scopes, backfilled = false } = {}) {
  const ns = namespace();
  const env = {
    WORKSPACE_STORE: ns,
    GATEWAY_SECRET: SECRET,
    CONTROL_PLANE_URL: "https://control.invalid",
    CONTROL_PLANE_SECRET: "x".repeat(40),
  };
  const token = objectToken("access", PWID, "a".repeat(43));
  const access = workspaceClient(env, PWID).access;
  await access.pin(USER);
  await access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "owner", groups: [], at: 1 }]);
  await giveToken({ env, clientId, ...(scopes === undefined ? {} : { scopes }) }, token);
  await access.setHome(ACCESS_HOMES.OBJECT);
  const client = workspaceClient(env, PWID);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${PWID}`));
  object.store.rows.pinWorkspace(PWID);
  object.store.rows.put(rows);
  object.store.rows.putRules(RULES);
  object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "owner", groups: [], at: 1 }]);
  object.store.members.setHome("object");
  object.store.binding.put({ sealed: await sealBinding(answerFor(PWID, RULES, backfilled), { secret: SECRET, workspaceId: PWID }), at: Date.now(), epoch: object.store.binding.get().epoch });
  for (const [key, text] of bodies) await client.bodies.put(key, text);
  if (bodies.length > 0) object.store.rows.markBackfilled(1);
  if (flags.length > 0) await access.flags.put({ flags, at: 1 });
  return { ns, env, token, clientId, object, client };
}

export const post = (w, address, body) =>
  worker.fetch(
    new Request(`https://gateway.test${address}`, {
      method: "POST",
      headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    w.env,
    createWorkerCtx(),
  );

export const liveAt = (w, path) => w.object.store.rows.byPath(path);
