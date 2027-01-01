/**
 * A test's workspaces on their own objects, as every real one is, while the test goes on writing and reading its notes
 * by name in the bucket it made: `notesOnObjects(controlPlane, env)`.
 *
 * The bucket is the fixture's ledger, never the gateway's source. Before an object answers, a note the test put in,
 * changed or took out of the ledger is put into the object, its row beside it; after it answers, what the object now
 * holds is written back into the ledger under the note's name. The gateway itself reads and writes the real
 * `WorkspaceStore` over SQLite, and lays its own copies in the same bucket under `notes/<id>.md`, which the ledger skips.
 */
import { WorkspaceStore } from "../src/workspaceStore.js";
import { seedAccess, basesOf } from "../src/benchWorld/access.js";
import { texKeyFor } from "../src/store/texRouting.js";
import { callTexStore, texStoreStub } from "../src/texStore/wire.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { createHash } from "node:crypto";

const BACKUP = /^(?:notes|files)\/[0-9a-f]{8}-[0-9a-f-]{27}\.[A-Za-z0-9]+$/;
const plumbing = (key) => key.startsWith(".") || key.includes("/.") || key === "privacy.md" || BACKUP.test(key);
const noteIdOf = (workspaceId, path) => {
  const hex = createHash("sha256").update(`${workspaceId}\0${path}`).digest("hex");
  return `0199a000-${hex.slice(0, 4)}-7${hex.slice(4, 7)}-8${hex.slice(7, 10)}-${hex.slice(10, 22)}`;
};
const foldersOf = (path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
const isNote = (path) => /\.(?:md|csv|json|txt|html)$/i.test(path);

export function notesOnObjects(controlPlane, env) {
  // A suite that swaps its env in later has none to give yet.
  if (env === null || env === undefined) return null;
  const objects = new Map();

  function open(workspaceId) {
    if (objects.has(workspaceId)) return objects.get(workspaceId);
    const { sql, transact } = durableSqlite();
    const name = `workspace:${workspaceId}`;
    const held = new Map();
    const object = new WorkspaceStore({
      id: { name, toString: () => name },
      storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {}, get: async (key) => held.get(key), put: async (key, value) => void held.set(key, value), delete: async (key) => held.delete(key) },
      waitUntil: (work) => void Promise.resolve(work).catch(() => {}),
      blockConcurrencyWhile: async (run) => await run(),
      getWebSockets: () => [], acceptWebSocket() {}, setWebSocketAutoResponse() {},
    }, env);
    const store = object.ready();
    store.rows.pinWorkspace(workspaceId);
    store.rows.setHome("object");
    store.rows.setEncryption("none");
    store.rows.markBackfilled(1);
    const made = { object, store, seen: new Map(), rules: null, busy: Promise.resolve() };
    objects.set(workspaceId, made);
    return made;
  }

  async function pull(workspaceId) {
    const ledger = controlPlane.ledgerOfNotes(workspaceId);
    if (ledger === null) return;
    const { store, seen } = open(workspaceId);
    const now = new Map((await ledger.list()).filter(({ key }) => !plumbing(key)).map((entry) => [entry.key, entry]));
    for (const [path, entry] of now) {
      if (seen.get(path)?.ledger === entry.etag) continue;
      const bytes = await ledger.read(path);
      const row = store.rows.byPath(path);
      const noteId = row?.noteId ?? noteIdOf(workspaceId, path);
      store.rows.put(foldersOf(path).filter((folder) => store.rows.byPath(folder) === null).map((folder) => ({ id: `d-${noteIdOf(workspaceId, folder)}`, path: folder, kind: "folder", ...(folder === "tex" ? { role: "tex" } : {}), at: 1 })));
      const ext = path.slice(path.lastIndexOf(".") + 1);
      const own = isNote(path) ? `notes/${noteId}.md` : `files/${noteId}.${ext}`;
      const tex = controlPlane.kindOf(workspaceId) === "personal" && path.startsWith("tex/") && isNote(path) && env.TEX_STORE;
      const storageKey = row?.storageKey ?? (tex ? texKeyFor(`person:${workspaceId}`, own) : own);
      let etag = entry.etag;
      if (tex) etag = (await callTexStore(texStoreStub(env, { person: workspaceId }), "put", { key: storageKey, options: {} }, bytes))?.etag ?? etag;
      else if (isNote(path)) ({ etag } = await store.objects.put(storageKey, bytes));
      else await ledger.write(storageKey, bytes);
      store.rows.put([{ id: row?.id ?? `f-${noteId}`, path, noteId, kind: "file", storageKey, etag, size: bytes.length, uploaded: entry.uploaded ?? Date.now(), at: Date.now() }]);
      seen.set(path, { ledger: entry.etag, object: etag });
    }
    for (const path of [...seen.keys()]) {
      if (now.has(path)) continue;
      const row = store.rows.byPath(path);
      if (row !== null) { store.rows.remove([row.id], Date.now()); if (row.storageKey?.startsWith("notes/")) await store.objects.delete(row.storageKey); }
      seen.delete(path);
    }
    const rules = await controlPlane.rulesOf(workspaceId);
    const made = open(workspaceId);
    if (made.rules !== rules.etag) {
      made.rules = rules.etag;
      for (const { prefix } of rules.folders) if (store.rows.byPath(prefix) === null) store.rows.put([{ id: `d-${noteIdOf(workspaceId, prefix)}`, path: prefix, kind: "folder", at: 1 }]);
      seedAccess(store, { bases: basesOf(rules).filter(({ base }) => base === "private" || base === "team") });
    }
  }

  async function push(workspaceId) {
    const ledger = controlPlane.ledgerOfNotes(workspaceId);
    if (ledger === null) return;
    const { store, seen } = open(workspaceId);
    const held = new Map();
    for (let after = null; ; ) {
      const page = store.rows.list({ after, limit: 1000 });
      for (const row of page.rows) if (row.kind === "file" && !plumbing(row.path)) held.set(row.path, row);
      if (!page.next && !page.after) break;
      after = page.next ?? page.after;
    }
    for (const [path, row] of held) {
      if (seen.get(path)?.object === row.etag) continue;
      const body = row.storageKey?.startsWith("notes/") ? await store.objects.get(row.storageKey) : null;
      if (body === null) continue;
      const etag = await ledger.write(path, new Uint8Array(await new Response(body.body).arrayBuffer()));
      seen.set(path, { ledger: etag, object: row.etag });
    }
    for (const path of [...seen.keys()]) if (!held.has(path)) { await ledger.remove(path); seen.delete(path); }
  }

  const WRITES = /put|delete|create|commit|replace|move|write|access|trash|arrange|apply|batch|save/i;
  env.WORKSPACE_STORE = {
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      const workspaceId = id.name.replace(/^workspace:/, "");
      return {
        async fetch(request) {
          const made = open(workspaceId);
          const inTurn = (work) => { const next = made.busy.then(work); made.busy = next.catch(() => {}); return next; };
          await inTurn(() => pull(workspaceId));
          const response = await made.object.fetch(request);
          if (WRITES.test(request.headers?.get("x-tex-call") ?? "")) await inTurn(() => push(workspaceId));
          return response;
        },
      };
    },
  };
  controlPlane.onObjects();
  return { open, pull, push };
}
