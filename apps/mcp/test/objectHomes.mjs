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
import { noteBorn } from "../src/workspaceStore/moveLog.js";
import { keepRules } from "../src/workspaceStore/accessWrite.js";
import { seedAccess, basesOf } from "../src/benchWorld/access.js";
import { idKeyFor } from "../src/store/noteIdKeys.js";
import { texKeyFor } from "../src/store/texRouting.js";
import { texBucket, texStoreStub } from "../src/texStore/wire.js";
import { durableSqlite } from "./durableSqlite.mjs";
import folderRoles from "../../../packages/shared/src/folderRoles.cjs";
import { createHash } from "node:crypto";

const BACKUP = /^(?:notes|files)\/[0-9a-f]{8}-[0-9a-f-]{27}\.[A-Za-z0-9]+$/;
const plumbing = (key) => key.startsWith(".") || key.includes("/.") || key === "privacy.md" || BACKUP.test(key);
const noteIdOf = (workspaceId, path) => {
  const hex = createHash("sha256").update(`${workspaceId}\0${path}`).digest("hex");
  return `0199a000-${hex.slice(0, 4)}-7${hex.slice(4, 7)}-8${hex.slice(7, 10)}-${hex.slice(10, 22)}`;
};
/** A new note's id: a note that was here and has moved on keeps its own. */
const freshId = (store, workspaceId, path, again = "") => {
  const id = noteIdOf(workspaceId, `${path}${again}`);
  return store.rows.byNoteId(id) === null && store.rows.byId?.(`f-${id}`) == null ? id : freshId(store, workspaceId, path, `${again}+`);
};
/** A folder's row, doing its built-in job where it has a job's name at the top and nothing else does the job. */
const folderRow = (store, workspaceId, path) => {
  const job = path.includes("/") ? null : folderRoles.jobOfName(path);
  return { id: `d-${noteIdOf(workspaceId, path)}`, path, kind: "folder", ...(job !== null && store.rows.foldersByRole(job).length === 0 ? { role: job } : {}), at: 1 };
};
const contentEtag = (bytes) => createHash("sha256").update(bytes).digest("hex");
const foldersOf = (path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
const isNote = (path) => /\.(?:md|csv|json|txt|html)$/i.test(path);

/** An etag's version: a read's also names the note, as `@name/<id>:<version>`, and a create's doesn't. */
export const versionOf = (etag) => etag.slice(etag.lastIndexOf(":") + 1);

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
    store.moveLinks?.refresh(); // the move log, for a test whose env turns it on
    const made = { object, store, seen: new Map(), rules: null, given: new Set(), busy: Promise.resolve() };
    objects.set(workspaceId, made);
    return made;
  }

  // A seed write for a person's Tex goes to this same object. Going through
  // the fixture again would queue another pull behind the one doing the write.
  const seedEnv = { WORKSPACE_STORE: {
    idFromName: (name) => ({ name, toString: () => name }),
    get: (id) => open(id.name.replace(/^workspace:/, "")).object,
  } };

  async function pull(workspaceId) {
    const ledger = controlPlane.ledgerOfNotes(workspaceId);
    if (ledger === null) return;
    const { store, seen } = open(workspaceId);
    const now = new Map((await ledger.list()).filter(({ key }) => !plumbing(key)).map((entry) => [entry.key, entry]));
    for (const [path, entry] of now) {
      if (entry.etag !== undefined && seen.get(path)?.ledger === entry.etag) continue;
      const bytes = await ledger.read(path);
      // A bucket of a test's own may list no etags: its bytes say what changed.
      entry.etag ??= contentEtag(bytes);
      if (seen.get(path)?.ledger === entry.etag || seen.get(path)?.content === entry.etag) continue;
      const row = store.rows.byPath(path);
      const noteId = row?.noteId ?? freshId(store, workspaceId, path);
      store.rows.put(foldersOf(path).filter((folder) => store.rows.byPath(folder) === null).map((folder) => folderRow(store, workspaceId, folder)));
      const own = idKeyFor(noteId, path);
      const tex = controlPlane.kindOf(workspaceId) === "personal" && path.startsWith("tex/") && isNote(path) && env.TEX_STORE;
      const storageKey = row?.storageKey ?? (tex ? texKeyFor(`person:${workspaceId}`, own) : own);
      let etag = entry.etag;
      if (tex) etag = (await texBucket(texStoreStub(seedEnv, { person: workspaceId })).put(own, bytes)).etag;
      else if (own.startsWith("notes/")) ({ etag } = await store.objects.put(storageKey, bytes));
      else await ledger.write(storageKey, bytes);
      store.rows.put([{ id: row?.id ?? `f-${noteId}`, path, noteId, kind: "file", storageKey, etag, size: bytes.length, uploaded: entry.uploaded ?? Date.now(), at: Date.now() }]);
      if (row === null && store.moveLinks?.kept()) noteBorn(store.sql, storageKey);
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
      for (const { prefix } of rules.folders) if (store.rows.byPath(prefix) === null) store.rows.put([folderRow(store, workspaceId, prefix)]);
      const bases = basesOf(rules).map((base) => ({ ...base, kind: store.rows.byPath(base.path)?.kind ?? base.kind }));
      // A tier the rules no longer give is taken off its row, or it would go on answering for it.
      const named = new Set(bases.map(({ path }) => path));
      for (const row of store.access.set()?.rows ?? []) {
        if (row.base !== null && made.given.has(row.path) && !named.has(row.path)) store.access.writeRecord({ ...row, base: null }, store.access.set().version + 1);
      }
      made.given = named;
      const tiers = bases.filter(({ base }) => base === "private" || base === "team");
      const { version } = seedAccess(store, { bases: tiers });
      // A group's rule is no tier, and rules a test holds are one reader's whole view: both are kept as they were given.
      const { held, ...given } = rules;
      if (held || tiers.length !== bases.length) for (const audience of held ? ["member", "guest"] : ["member"]) store.rows.putRules({ ...given, accessVersion: version }, audience);
      const guest = controlPlane.guestRulesOf(workspaceId);
      if (guest !== null) store.rows.putRules({ ...guest, accessVersion: version }, "guest");
    }
  }

  /** A row's bytes where the gateway keeps them: a note's in the object, a file's in the bucket, and null in Tex's store. */
  async function bytesOf(ledger, store, key) {
    if (key?.startsWith("files/")) return await ledger.read(key).catch(() => null);
    const found = key?.startsWith("notes/") ? await store.objects.get(key) : null;
    return found === null ? null : new Uint8Array(await new Response(found.body).arrayBuffer());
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
      const bytes = await bytesOf(ledger, store, row.storageKey);
      if (bytes === null) continue;
      const etag = await ledger.write(path, bytes);
      seen.set(path, { ledger: etag, object: row.etag, content: contentEtag(bytes) });
    }
    for (const path of [...seen.keys()]) if (!held.has(path)) { await ledger.remove(path); seen.delete(path); }
  }

  /** The name of every note whose text an object handed the gateway through a plain read, as opposed to a question about it. */
  const fetched = [];
  /** What every other question was answered with, while a test listens (`listen`): a note's text comes back in those too. */
  let answers = null;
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
          const before = made.store.rows.rules("member")?.etag;
          const response = await made.object.fetch(request);
          const said = JSON.parse(decodeURIComponent(request.headers?.get("x-tex-call") ?? "null"));
          const noteId = said?.op === "get" && response.body !== null ? /^notes\/([0-9a-f-]{36})\./.exec(said.key)?.[1] : undefined;
          if (noteId !== undefined) fetched.push(made.store.rows.byNoteId(noteId)?.path ?? noteId);
          else if (answers !== null && response.body !== null) answers.push(await response.clone().text());
          const current = made.store.rows.rules("member");
          // A move changes the rules' paths, and not their version.
          if (current && current.etag !== before) controlPlane.keepObjectRules(workspaceId, current);
          if (WRITES.test(request.headers?.get("x-tex-call") ?? "")) await inTurn(() => push(workspaceId));
          return response;
        },
      };
    },
  };
  controlPlane.onObjects();
  /** The workspace's editing history dropped, for a test that puts a note's text in place as if it were newly made. */
  async function forgetHistory(workspaceId) {
    const { store } = open(workspaceId);
    const { objects } = await store.objects.list({ prefix: ".context/collaboration/" });
    for (const { key } of objects) await store.objects.delete(key);
  }
  /** A note or folder closed to all but owners and `grantees`, as its own row: what a group's rule in a test's manifest is not. Answers the row's token. */
  async function closeTo(workspaceId, path, grantees = []) {
    await pull(workspaceId);
    const { store } = open(workspaceId);
    const row = store.rows.byPath(path);
    const version = store.access.set().version + 1;
    store.access.writeRecord({ token: row.noteId ?? row.id, kind: row.kind, path, base: "private", grantees }, version);
    keepRules({ access: store.access, rows: store.rows, now: Date.now() }, version);
    controlPlane.keepObjectRules(workspaceId, store.rows.rules("member"));
    return row.noteId ?? row.id;
  }
  /** Forgets what was handed over so far, and starts keeping every answer, for `handed`. */
  function listen() {
    fetched.length = 0;
    answers = [];
  }
  /** Whether the gateway was handed a note's text since `listen`, by a plain read or inside any other answer. */
  async function handed(workspaceId, path) {
    const { store } = open(workspaceId);
    const row = store.rows.byPath(path);
    const bytes = row && await bytesOf(controlPlane.ledgerOfNotes(workspaceId), store, row.storageKey);
    if (!bytes) throw new Error(`no such note to listen for: ${path}`);
    const text = JSON.stringify(new TextDecoder().decode(bytes).trim()).slice(1, -1);
    return fetched.includes(path) || answers.some((answer) => answer.includes(text));
  }
  return { open, pull, push, forgetHistory, closeTo, fetched, listen, handed };
}

/** `env`, for a suite that makes one per case: the workspaces of `controlPlane` on objects of its own. */
export function withNotesOnObjects(controlPlane, env) {
  notesOnObjects(controlPlane, env);
  return env;
}

/**
 * `env` with its workspaces' objects answering some calls as a test says: `answer(op, call)` returns the body to answer
 * with (or a whole `Response`), or undefined to let the object answer. `pass()` is the object's own answer, for a case
 * about what happens just after a call landed.
 */
export function objectsAnswering(env, answer) {
  const real = env.WORKSPACE_STORE;
  const get = (id) => ({
    async fetch(request) {
      const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
      const pass = () => real.get(id).fetch(request);
      const said = await answer(call.op, call, pass);
      if (said instanceof Response) return said;
      return said === undefined ? await pass() : new Response(JSON.stringify(said), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });
  return { ...env, WORKSPACE_STORE: { idFromName: (name) => real.idFromName(name), get } };
}

/** A workspace's object that is there and answers nothing, for a case about what is built around it. */
export const silentObjects = () => ({ idFromName: (name) => ({ name }), get: () => ({ fetch: async () => new Response("{}", { status: 503 }) }) });
/** What the control plane answers a session's open with, for a stub of it that has only the one workspace. */
export const openedOn = (binding, extra = {}) => ({ binding, privacy: { etag: "rules-1", accessVersion: 1, folders: [], notes: [] }, ...extra });
