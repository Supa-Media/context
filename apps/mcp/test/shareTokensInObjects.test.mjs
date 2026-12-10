// Share links held in the sharing workspace's own object with only a hash of each token (src/workspaceStore/
// shareTokens.js; projects/off-convex/share-tokens-out.md, steps 1 and 2). Proves the six the plan names:
//   1. revoke is one delete, and the link dies at once;
//   2. a token from workspace A never opens workspace B;
//   3. a tampered workspace id looks like a missing share;
//   4. a named share still needs the addressed person (and a re-claimed handle is not them);
//   5. a folder link still narrows through the live rows (private subfolder, held-back note, group note);
//   6. old links keep resolving after the copy, through the gateway's hash index, with Convex out of the path.
// And the contract around them: the token never lands in the object, a copy is whole and never rolled back by an
// older one, an object that cannot judge yet says so, the index is set once, and the door never writes the index.
//
// Sabotage, each confirmed to fail here: skip the delete in `remove` (test 1), send every new-format token to one
// fixed workspace in `resolveShareToken` (test 3), return true from `addressedTo` for a name share (test 4), drop the
// `sees(path)` check under a folder (test 5), and skip `indexShare` for legacy rows (tests 2, 6 and the index test).
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import {
  checkShareRow,
  parseShareToken,
  resolveShareToken,
  shareObjectToken,
  shareTokenHash,
  workspaceShareTokens,
} from "../src/workspaceStore/shareTokens.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";
import { shareIndexClient } from "../src/workspaceStore/shareIndex.js";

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

// Fake identifiers and tokens only.
const NOTE = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const LEGACY = (n) => String(n).repeat(64).slice(0, 64).replace(/[^0-9a-f]/g, "a");
const SECRET = (c) => c.repeat(43);
const RULES = {
  accessVersion: 1,
  folders: [
    { prefix: "plans", visibility: "team" },
    { prefix: "plans/secret", visibility: "private" },
    { prefix: "plans/design", visibility: "@#design" },
  ],
  notes: [{ path: "plans/held.md", visibility: "private" }],
};

/** One world: named objects, each a workspace object or an index object, served as the Durable Object serves them. */
function world() {
  const objects = new Map();
  const open = (name) => {
    if (!objects.has(name)) {
      const sql = durableSql();
      const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql), shareTokens: workspaceShareTokens(sql) };
      // The object's own index writer, as `workspaceStore.js` wires it: the real client over the binding below.
      store.indexShare = async (hash, workspaceId) => await shareIndexClient(env, hash)?.set(workspaceId);
      objects.set(name, store);
    }
    return objects.get(name);
  };
  // The `WORKSPACE_STORE` binding's stand-in: each name opens its object, served as the Durable Object serves it.
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: (name) => ({ fetch: async (request) => await serveWorkspaceStore(open(name), request) }),
    },
  };
  const call = async (name, op, fields = {}) => {
    const response = await serveWorkspaceStore(open(name), new Request("https://ws/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify(fields) }));
    return await response.json();
  };
  const workspace = (id) => {
    const store = open(`workspace:${id}`);
    store.rows.pinWorkspace(id);
    return {
      store,
      ask: async (op, fields = {}) => await call(`workspace:${id}`, op, { ...fields, workspaceId: id }),
    };
  };
  // The gateway's two clients, as `api.js` and `shareIndex.js` give them, over the same objects.
  const clients = {
    objects: (id) => ({ open: async (fields) => await call(`workspace:${id}`, "ws.shares.open", { ...fields, workspaceId: id }) }),
    index: (hash) => shareIndexClient(env, hash),
  };
  return { workspace, clients, objects };
}

/** A workspace on its object, with the tree and rules the tests read. */
function seeded(w, id) {
  const ws = w.workspace(id);
  ws.store.rows.setHome("object");
  ws.store.rows.putRules(RULES);
  ws.store.rows.put([
    { id: `${id}-r1`, noteId: NOTE(1), path: "plans/q1.md", kind: "file", at: 10 },
    { id: `${id}-r2`, noteId: NOTE(2), path: "plans", kind: "folder", at: 10 },
    { id: `${id}-r3`, noteId: NOTE(3), path: "plans/secret", kind: "folder", at: 10 },
    { id: `${id}-r4`, noteId: NOTE(4), path: "plans/secret/salary.md", kind: "file", at: 10 },
    { id: `${id}-r5`, noteId: NOTE(5), path: "plans/held.md", kind: "file", at: 10 },
    { id: `${id}-r6`, noteId: NOTE(6), path: "plans/design/logo.md", kind: "file", at: 10 },
    { id: `${id}-r7`, noteId: NOTE(7), path: "plans/q2.md", kind: "file", at: 10 },
  ]);
  return ws;
}

async function shareRow(token, fields = {}) {
  return {
    tokenHash: await shareTokenHash(token),
    format: parseShareToken(token).format,
    shareId: fields.shareId ?? "s1",
    entryNoteId: NOTE(1),
    entryKind: "note",
    recipientKind: "anyone",
    recipient: "",
    recipientHeldSince: null,
    sharedBy: "u-owner",
    createdAt: 5,
    ...fields,
  };
}

const opened = async (w, token, extra = {}) => (await resolveShareToken(token, { ...w.clients, ...extra }))?.answer ?? null;

test("1: revoke is one delete, and the link dies at once", { skip }, async () => {
  const w = world();
  const ws = seeded(w, "wsA");
  const token = shareObjectToken("wsA", SECRET("a"));
  await ws.ask("ws.shares.replace", { rows: [await shareRow(token)], at: 100 });
  assert.equal((await opened(w, token)).view.path, "plans/q1.md");

  const answer = await ws.ask("ws.shares.remove", { tokenHashes: [await shareTokenHash(token)] });
  assert.equal(answer.removed, 1);
  assert.deepEqual(await opened(w, token), { served: true, view: null });
  // Nothing else had to change: no row, no index, no Convex.
  assert.equal(ws.store.shareTokens.list().length, 0);
});

test("2: a token from workspace A never opens workspace B", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const b = seeded(w, "wsB");
  const tokenA = shareObjectToken("wsA", SECRET("a"));
  await a.ask("ws.shares.replace", { rows: [await shareRow(tokenA)], at: 100 });
  await b.ask("ws.shares.replace", { rows: [], at: 100 });
  // B holds the same note id at the same path: still nothing, because B holds no row for A's hash.
  assert.deepEqual(await b.ask("ws.shares.open", { tokenHash: await shareTokenHash(tokenA) }), { served: true, view: null });
  // A's token, its secret moved under B's id, is a different token B does not hold either.
  assert.deepEqual(await opened(w, shareObjectToken("wsB", SECRET("a"))), { served: true, view: null });
  // An old link's index names A, never B.
  const legacy = LEGACY(1);
  await a.ask("ws.shares.replace", { rows: [await shareRow(tokenA), await shareRow(legacy, { shareId: "s2" })], at: 200 });
  assert.equal((await resolveShareToken(legacy, w.clients)).workspaceId, "wsA");
  const indexAnswer = await w.objects.get(`share:${await shareTokenHash(legacy)}`);
  assert.ok(indexAnswer, "the index object exists");
});

test("3: a tampered workspace id looks like a missing share", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const token = shareObjectToken("wsA", SECRET("a"));
  await a.ask("ws.shares.replace", { rows: [await shareRow(token)], at: 100 });
  const never = await opened(w, shareObjectToken("wsA", SECRET("z")));
  const tampered = await opened(w, token.replace("cst1.wsA.", "cst1.wsZ."));
  // `wsZ` has never been seeded: it cannot judge, the same as any workspace with no copy, never a different refusal.
  assert.deepEqual(never, { served: true, view: null });
  assert.deepEqual(tampered, { served: false });
  seeded(w, "wsZ");
  await w.workspace("wsZ").ask("ws.shares.replace", { rows: [], at: 100 });
  assert.deepEqual(await opened(w, token.replace("cst1.wsA.", "cst1.wsZ.")), never);
  // Malformed tokens resolve nothing at all.
  for (const bad of [`${token}x`, token.slice(1), "cst1..x", "", LEGACY(1).toUpperCase()]) assert.equal(await resolveShareToken(bad, w.clients), null);
});

test("4: a named share still needs the addressed person", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const byName = shareObjectToken("wsA", SECRET("n"));
  const byEmail = shareObjectToken("wsA", SECRET("e"));
  const toMembers = shareObjectToken("wsA", SECRET("m"));
  await a.ask("ws.shares.replace", {
    rows: [
      await shareRow(byName, { shareId: "s1", recipientKind: "name", recipient: "Lk", recipientHeldSince: 50 }),
      await shareRow(byEmail, { shareId: "s2", recipientKind: "email", recipient: "lk@example.com" }),
      await shareRow(toMembers, { shareId: "s3", recipientKind: "members" }),
    ],
    at: 100,
  });
  const lk = { userId: "u-lk", handles: [{ name: "lk", heldSince: 40 }], emails: ["LK@example.com"] };
  const stranger = { userId: "u-x", handles: [{ name: "x", heldSince: 1 }], emails: ["x@example.com"] };
  const reclaimed = { userId: "u-new", handles: [{ name: "lk", heldSince: 90 }], emails: [] };

  assert.equal((await opened(w, byName, { reader: lk })).view.path, "plans/q1.md");
  assert.deepEqual(await opened(w, byName), { served: true, view: null }, "nobody signed in");
  assert.deepEqual(await opened(w, byName, { reader: stranger }), { served: true, view: null });
  assert.deepEqual(await opened(w, byName, { reader: reclaimed }), { served: true, view: null }, "a handle freed and re-claimed later");
  assert.equal((await opened(w, byEmail, { reader: lk })).view.path, "plans/q1.md");
  assert.deepEqual(await opened(w, byEmail, { reader: stranger }), { served: true, view: null });
  // An expired link is refused like every other.
  const expired = shareObjectToken("wsA", SECRET("x"));
  await a.ask("ws.shares.replace", { rows: [await shareRow(expired, { shareId: "s9", expiresAt: 1 })], at: 150 });
  assert.deepEqual(await opened(w, expired), { served: true, view: null });
  // A members link needs a member of this workspace, by the object's own member rows.
  assert.deepEqual(await opened(w, toMembers, { reader: lk }), { served: true, view: null });
});

test("5: a folder link still narrows through the live rows", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const folder = shareObjectToken("wsA", SECRET("f"));
  await a.ask("ws.shares.replace", { rows: [await shareRow(folder, { entryNoteId: NOTE(2), entryKind: "folder" })], at: 100 });
  const at = async (path) => (await opened(w, folder, { path }))?.view ?? null;
  assert.equal((await at("plans")).kind, "folder");
  assert.equal((await at("plans/q1.md")).path, "plans/q1.md");
  assert.equal(await at("plans/secret/salary.md"), null, "a private subfolder is absent");
  assert.equal(await at("plans/held.md"), null, "a note held back by name is absent");
  assert.equal(await at("plans/design/logo.md"), null, "a note pointed at a group is absent: no granted names");
  assert.equal(await at("other/q1.md"), null, "nothing outside the folder");
  assert.equal(await at("plansX/q1.md"), null, "a sibling sharing the prefix is outside");
  // The live rows decide, not the copy: a note made private after the share is gone through it at once.
  a.store.rows.putRules({ ...RULES, accessVersion: 2, notes: [...RULES.notes, { path: "plans/q1.md", visibility: "private" }] });
  assert.equal(await at("plans/q1.md"), null);
  // A note link is that note only.
  const note = shareObjectToken("wsA", SECRET("q"));
  await a.ask("ws.shares.replace", { rows: [await shareRow(note, { entryNoteId: NOTE(7) })], at: 200 });
  assert.equal((await opened(w, note)).view.path, "plans/q2.md");
  assert.deepEqual(await opened(w, note, { path: "plans/q1.md" }), { served: true, view: null });
});

test("6: old links keep resolving after the copy, through the gateway's hash index", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const old = LEGACY(7);
  // Before the copy: no index, no row. The caller still asks Convex, as today (resolve is null).
  assert.equal(await resolveShareToken(old, w.clients), null);
  const copied = await a.ask("ws.shares.replace", { rows: [await shareRow(old)], at: 100 });
  assert.deepEqual(copied, { served: true, kept: true, count: 1, unindexed: 0 });
  const found = await resolveShareToken(old, w.clients);
  assert.equal(found.workspaceId, "wsA");
  assert.equal(found.answer.view.path, "plans/q1.md");
  // The note moves: the link follows its note id.
  a.store.rows.put([{ id: "wsA-r1", noteId: NOTE(1), path: "plans/renamed.md", kind: "file", at: 20 }]);
  assert.equal((await resolveShareToken(old, w.clients)).answer.view.path, "plans/renamed.md");
  // A second copy keeps it working; the index is set once.
  await a.ask("ws.shares.replace", { rows: [await shareRow(old)], at: 200 });
  assert.equal((await resolveShareToken(old, w.clients)).workspaceId, "wsA");
});

test("the token never lands in the object, and a row is checked", () => {
  assert.throws(() => checkShareRow({ token: "x", tokenHash: "0".repeat(64) }), /never the token/);
  assert.throws(() => checkShareRow({ tokenHash: "nothex", format: "legacy" }), /sha256/);
  const base = { tokenHash: "a".repeat(64), format: "legacy", shareId: "s", entryNoteId: NOTE(1), entryKind: "note", recipientKind: "anyone", recipient: "", sharedBy: "u", createdAt: 1 };
  assert.equal(checkShareRow(base).recipientHeldSince, null);
  assert.throws(() => checkShareRow({ ...base, recipient: "someone" }), /recipient/);
  assert.throws(() => checkShareRow({ ...base, recipientKind: "name", recipient: "" }), /recipient/);
  assert.throws(() => checkShareRow({ ...base, entryKind: "file" }), /note or a folder/);
  assert.equal(checkShareRow(base).expiresAt, null);
});

test("a copy is whole, an older copy never rolls a newer one back, and an object that cannot judge says so", { skip }, async () => {
  const w = world();
  const a = w.workspace("wsA");
  const token = shareObjectToken("wsA", SECRET("a"));
  // Home not the object yet: not this object's to judge.
  await a.ask("ws.shares.replace", { rows: [await shareRow(token)], at: 100 });
  assert.deepEqual(await a.ask("ws.shares.open", { tokenHash: await shareTokenHash(token) }), { served: false });
  a.store.rows.setHome("object");
  assert.deepEqual(await a.ask("ws.shares.open", { tokenHash: await shareTokenHash(token) }), { served: false }, "no rules held yet");
  a.store.rows.putRules(RULES);
  a.store.rows.put([{ id: "r1", noteId: NOTE(1), path: "plans/q1.md", kind: "file", at: 10 }]);
  assert.equal((await a.ask("ws.shares.open", { tokenHash: await shareTokenHash(token) })).view.path, "plans/q1.md");
  // A late, older copy that still had the share does not bring it back after a newer one without it.
  await a.ask("ws.shares.replace", { rows: [], at: 300 });
  assert.equal((await a.ask("ws.shares.replace", { rows: [await shareRow(token)], at: 200 })).kept, false);
  assert.deepEqual(await a.ask("ws.shares.open", { tokenHash: await shareTokenHash(token) }), { served: true, view: null });
  const digest = await a.ask("ws.shares.digest");
  assert.equal(digest.count, 0);
  assert.equal(digest.at, 300);
  // Two rows with one hash are refused whole.
  const refused = await a.ask("ws.shares.replace", { rows: [await shareRow(token), await shareRow(token, { shareId: "s2" })], at: 400 });
  assert.ok(refused.error);
});

test("an index is set once and never pointed at another workspace", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const b = seeded(w, "wsB");
  const old = LEGACY(3);
  await a.ask("ws.shares.replace", { rows: [await shareRow(old)], at: 100 });
  // B claiming A's old link is not kept: the index stays A's, and B's own row cannot be reached through it.
  const answer = await b.ask("ws.shares.replace", { rows: [await shareRow(old)], at: 100 });
  assert.equal(answer.unindexed, 1);
  assert.equal((await resolveShareToken(old, w.clients)).workspaceId, "wsA");
});

test("the door never writes or reads a share index", async () => {
  for (const op of ["share.index.set", "share.index.get"]) {
    const request = new Request("https://gw/internal/workspace-store", {
      method: "POST",
      headers: { Authorization: "Bearer s3cret-for-test", "x-workspace-ticket": "t", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
      body: "{}",
    });
    const response = await handleWorkspaceStoreDoor(request, { GATEWAY_SECRET: "s3cret-for-test" }, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "wsA", owners: [] }) } });
    assert.equal(response.status, 403, `${op} is refused`);
  }
});
