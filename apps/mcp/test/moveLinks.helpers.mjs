// A real workspace object with the move log on, for the tests of links that follow a move (SUPA-378). Notes are saved,
// moved, trashed and pushed through the object's own calls, and repaired as the control plane's repair does it.
import assert from "node:assert/strict";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { moveReplay, readerReaches, recordFromWire, recordToWire, sealedRecord, sealedWaiting, settleNote, under } from "../src/moves/linkReplay.js";
import { canSee, effectiveVisibility } from "../src/privacy/engine.js";
import { parsedRules } from "../src/workspaceStore/parsedRules.js";
import { isEncryptedNote } from "../src/encryption/format.js";
import { linkTargetOf, parseLinks } from "../src/links.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { noteBorn, ruleVisAt } from "../src/workspaceStore/moveLog.js";
import { durableSqlite } from "./durableSqlite.mjs";

export const workspaceId = "ws_moves";

/**
 * One repair pass over a workspace object's notes, as `lib/nodes/movedLinks.ts` runs it. `between` runs after a page is
 * read, before it is saved; `mirrored` stands for the control plane taking what the object owes it.
 */
export async function repairLinks({ client, raw, mirrored = () => {}, saved = () => {}, between = async () => {}, pages = 40 }) {
  for (let page = 0; page < pages; page += 1) {
    const read = await client.links.waiting();
    if (read.served !== true || read.behind) return read;
    if (read.notes.length === 0 && !read.more) return { done: true };
    const replay = moveReplay(read.rows);
    const heldRules = raw.rows.rules("member");
    const parsed = heldRules === null ? null : parsedRules(heldRules);
    for (const note of read.notes) {
      const asked = [];
      const wire = recordFromWire(note.record);
      const movedOwn =
        replay.back(note.path, wire.saved) !== note.path ||
        read.rows.some((row) => row.seq > wire.saved && (under(note.path, row.from) || (row.to !== null && under(note.path, row.to))));
      // The same reach the repair and the sweep judge: could this note's readers open the target, by its rules now
      // and the narrowest visibility it had on the way here?
      const reach = (target, seen) => {
        if (parsed === null) return false;
        if (!canSee(target, "private", parsed.rules, parsed.overrides, null)) return false;
        const reader = effectiveVisibility(note.path, parsed.rules, parsed.overrides);
        return readerReaches(reader, effectiveVisibility(target, parsed.rules, parsed.overrides), seen);
      };
      const plan = (live) => isEncryptedNote(note.text)
        ? { text: null, changed: 0, record: movedOwn ? sealedRecord(read.tip) : sealedWaiting(wire, read.tip, (pin, since) => replay.forwardVisited(pin, since, Infinity, true), reach, { place: note.path, replay, ruleAt: (target, rv) => ruleVisAt(raw.sql, target, rv), rulesVersion: heldRules?.accessVersion ?? null }), targets: [] }
        : settleNote({ place: note.path, note: wire, text: note.text, replay, tip: read.tip, live, reaches: reach, rulesVersion: heldRules?.accessVersion ?? null, ruleAt: (target, rv) => ruleVisAt(raw.sql, target, rv) });
      plan((path) => (asked.push(path), false));
      const { live } = await client.links.live({ at: read.tip, paths: asked });
      await between(note);
      const done = plan((path) => live[asked.indexOf(path)] === true);
      const base = { key: note.key, etag: note.etag, rev: note.rev, record: recordToWire(done.record) };
      if (done.text === null) await client.links.settle({ base: read.base, losses: read.losses, notes: [base] });
      else saved(await client.links.save({ ...base, base: read.base, losses: read.losses, tip: read.tip, text: done.text, targets: done.targets }));
      mirrored();
    }
  }
  return { done: false };
}

export async function world(notes = {}, { flag = "on", ledger = [], rules = {} } = {}) {
  const real = durableSqlite();
  const db = { broken: null };
  const sql = {
    exec(query, ...binds) {
      if (db.broken?.(query, binds)) throw new Error("disk full");
      return real.sql.exec(query, ...binds);
    },
  };
  const state = {
    id: { toString: () => workspaceId },
    storage: { sql, transactionSync: real.transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  let object = null;
  const env = {
    CONTEXT_MOVE_LOG: flag,
    GATEWAY_SECRET: "fixture-only-secret-not-for-deployment",
    WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => object.fetch(request) }) },
  };
  /** The object as a deploy starts it, over the same storage. */
  const start = (value) => {
    env.CONTEXT_MOVE_LOG = value;
    object = new WorkspaceStore(state, { ...env });
    return object.ready();
  };
  let raw = start("off");
  raw.rows.pinWorkspace(workspaceId);
  let clock = Date.now();
  let next = 0;
  const call = async (op, body = {}) => {
    const response = await object.fetch(new Request("https://ws.test/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId, ...body }) }));
    return response.json();
  };
  const rowAt = (path) => raw.rows.byPath(path);
  const folder = (path) => {
    if (path === "" || rowAt(path) !== null) return;
    folder(path.split("/").slice(0, -1).join("/"));
    raw.rows.put([{ id: `folder-${(next += 1)}`, path, kind: "folder", at: (clock += 1) }]);
  };
  const keyOf = (id) => `notes/${id}.md`;
  const newId = () => `0199a000-0000-7000-8000-${String((next += 1)).padStart(12, "0")}`;
  const textOf = (id) => {
    const found = raw.objects.get(keyOf(id), {});
    return found === null ? null : new TextDecoder().decode(found.body);
  };
  const mirrored = () => raw.mirror.drop(raw.mirror.pending(1000).map((change) => change.seq));
  const client = workspaceClient(env, workspaceId);
  /** Who may read each top folder: `{projects: "team", hr: "private"}`, as the control plane pushes it. */
  const setRules = async (folders, version = 5) => {
    const access = Object.entries(folders).map(([path, base]) => ({ token: rowAt(path)?.id ?? path, kind: "folder", path, base, grantees: [] }));
    const seen = withChatSeal(access.map((row) => ({ path: row.path, noteId: row.token, kind: row.kind, base: row.base, grantees: [] })));
    const rulesOf = (audience) => ({ accessVersion: version, folders: renderAccess(seen, audience).rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })), notes: [] });
    const set = { version, rows: access, pending: [], accounts: false, sealsChats: false, moving: 0 };
    const applied = await call("ws.apply", { rows: [], removed: [], at: 1, rules: { member: rulesOf("member"), guest: rulesOf("guest") }, access: set });
    assert.equal(applied.access.kept, true, JSON.stringify(applied));
  };
  const w = {
    env, client, call, textOf, mirrored, setRules, keyOf, db,
    get raw() { return raw; },
    idAt: (path) => rowAt(path)?.noteId ?? null,
    pathOf: (id) => raw.rows.byNoteId(id)?.path ?? null,
    /** A new note at `path`. */
    async add(path, text = "") {
      folder(path.split("/").slice(0, -1).join("/"));
      const id = newId();
      raw.rows.put([{ id: `row-${id}`, path, noteId: id, storageKey: keyOf(id), kind: "file", at: (clock += 1) }]);
      noteBorn(raw.sql, keyOf(id));
      await raw.objects.put(keyOf(id), text);
      return id;
    },
    /** A whole-note save, as the gateway makes one. */
    async save(path, text) {
      const id = w.idAt(path);
      const { collaboration } = await client.collab.read({ path, byPath: true, start: true });
      const answer = await client.collab.replace({ path, key: keyOf(id), noteId: id, expectedEtag: collaboration.etag, text });
      assert.equal(answer.result?.text, text, JSON.stringify(answer).slice(0, 300));
      mirrored();
    },
    /** The object's own move, its change already taken by the mirror. */
    async move(from, to) {
      const answer = await client.write.move({ from, to, scope: "private", groups: [], userId: null });
      assert.equal(answer.ok, true, JSON.stringify(answer));
      mirrored();
    },
    /** Rows as the control plane pushes them: `{path: to}` for each, by the row now at `from`. */
    async push(moves, { removed = [], op = "ws.apply", ...more } = {}) {
      const rows = moves.map(([from, to]) => ({ ...rowAt(from), path: to, at: (clock += 1e6), objectAt: Number.MAX_SAFE_INTEGER }));
      return await call(op, { rows, removed: removed.map((path) => rowAt(path).id), at: (clock += 1e6), ...more });
    },
    async trash(path) {
      const answer = await client.write.trash({ path, scope: "private", groups: [], userId: null });
      mirrored();
      return answer.to;
    },
    async restore(from, to) {
      const answer = await client.write.restore({ from, to, scope: "private", groups: [], userId: null });
      assert.equal(answer.ok, true, JSON.stringify(answer));
      mirrored();
    },
    /** Empties the trash folder `path` went into. */
    async erase(path) {
      // It answers only once the mirror has it, and there is no control plane here to take it.
      await client.write.erase({ path: path.split("/").slice(0, 3).join("/"), scope: "private", groups: [], userId: null }).catch(() => {});
      assert.equal(rowAt(path), null);
      mirrored();
    },
    stats: () => raw.moveLinks.sweep.stats(),
    marks: (path) => raw.sql.exec("SELECT link FROM ws_link_state WHERE key = ? AND mark = 1 ORDER BY link", keyOf(w.idAt(path))).toArray().map((row) => row.link.slice(1)),
    /** One repair pass. `between` runs after a page is read, before it is saved. */
    repair: async (options = {}) => await repairLinks({ client, raw, mirrored, saved: (answer) => void (w.last = answer), ...options }),
    /** The id of the note each link in the note at `path` opens now, in order. */
    opens: (path) =>
      parseLinks(textOf(w.idAt(path))).map((link) => {
        const target = linkTargetOf(link, path);
        return target?.kind === "path" ? w.idAt(target.path) : null;
      }),
    /** Start the object again, as a deploy with the switch at `value` does. */
    restart: (value) => void (raw = start(value)),
  };
  raw.rows.setEncryption("none");
  for (const [path, text] of Object.entries(notes)) await w.add(path, text);
  for (const path of ["projects", "inbox", "archive"]) folder(path);
  await setRules({ projects: "team", inbox: "team", archive: "team", ...rules });
  // `ledger: null`: the control plane has never sent one.
  if (ledger !== null) await call("ws.forwarding.put", { version: 1, entries: ledger });
  raw.rows.setHome("object");
  raw.rows.markBackfilled(1);
  w.restart(flag);
  return w;
}
