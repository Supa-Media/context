// `ws.write.access` (src/workspaceStore/accessWrite.js, dispatched by serveWrites.js): an access change decided and
// committed in the workspace object. Proves: NOT_READY with no set held, with a parity check that was not equal, and
// with a chunked move part way; the owner's list change, an editor's base-only change, the member's and editor's
// refusals, and `add` merging with held grantees; CONFLICT, NO_ROW, the sealed chat homes and `accounts` grants; a
// no-op queues nothing and calls neither flush nor mirrorSoon; a narrowing is queued with `record.narrowing === true`
// and answers ok at once, with the rules already the new ones, never a flush and never a 503 MIRROR_PENDING, even
// while the mirror is behind; a widening is queued with `record.narrowing === false`; the version is max(clock, held +
// 1); a stale push at or below the minted version is never taken, one above it is; and a revoked grant is in neither
// audience's rules.
//
// Sabotage, confirmed to fail here: `narrowing` forced to false in accessWrite.js (the narrowing-record assertions fail).
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { accessRowFingerprint } from "../../../packages/shared/src/accessRowFingerprint.cjs";
import { shareCall } from "../src/workspaceStore/serveShares.js";

// Fake identifiers only.
const WS = "ws_one";
const FOLDER = "0190aaaa-0000-7000-8000-0000000000f0";
const PLAN = "0190aaaa-0000-7000-8000-00000000000a";
const ME = "0190aaaa-0000-7000-8000-00000000000b";
const OWNER = { role: "owner", userId: "user-owner" };
const EDITOR = { role: "editor", userId: "user-editor" };
const MEMBER = { role: "member", userId: "user-member" };
const U = { kind: "user", id: "user-u1", role: "view" };

const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

/** A workspace object's store as `ready()` builds it, over real SQLite, with its tree rows seeded. */
function objectStore({ flushDone = true } = {}) {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  const mirror = mirrorOutbox(sql);
  const counts = { flushes: 0, soon: 0 };
  const flush = { done: flushDone };
  const store = {
    sql,
    rows,
    access,
    mirror,
    transact,
    objects: texObjects(sql),
    flushMirror: async () => {
      counts.flushes += 1;
      return { done: flush.done };
    },
    mirrorSoon: () => {
      counts.soon += 1;
    },
  };
  rows.put([
    { id: FOLDER, path: "projects", kind: "folder", at: 1 },
    { id: "row-plan", noteId: PLAN, path: "projects/plan.md", kind: "file", at: 1 },
    { id: "row-me", noteId: ME, path: "notes/me.md", kind: "file", at: 1 },
    { id: "row-tex", path: "tex", kind: "folder", at: 1 },
    { id: "row-groups", path: "tex/groups", kind: "folder", at: 1 },
    { id: "row-chat", path: "tex/groups/x/a.md", kind: "file", at: 1 },
  ]);
  return { store, mirror, counts, flush };
}

/** An access set as the control plane pushes it (`{token, kind, path, base, grantees}` rows). */
function setOf(version, rows, extra = {}) {
  return { version, rows, pending: [], accounts: false, sealsChats: false, moving: 0, ...extra };
}

const FOLDER_TEAM = { token: FOLDER, kind: "folder", path: "projects", base: "team", grantees: [] };

/** A set row as `renderAccess` takes it (`AccessRow`). */
function toAccessRow(row) {
  return {
    path: row.path,
    noteId: row.token,
    kind: row.kind,
    grantees: row.grantees,
    ...(row.base ? { base: row.base } : {}),
    ...(row.sealed ? { sealed: true } : {}),
  };
}

/** The rules one audience is judged by, rendered by `renderAccess` (the gateway's port) from the rows as sent. */
function rendered(rows, audience, accessVersion) {
  const { rules, overrides } = renderAccess(rows.map(toAccessRow), audience);
  return {
    accessVersion,
    folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort(byKey("prefix")),
    notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort(byKey("path")),
  };
}

/** The rules a push carries for a set: the chat homes folder renders sealed in every workspace, as the control plane's does. */
function rulesOf(set) {
  const judged = [...set.rows, { path: "tex/groups", token: "sealed-chats", kind: "folder", grantees: [], sealed: true }];
  return { member: rendered(judged, "member", set.version), guest: rendered(judged, "guest", set.version) };
}

/** A Convex push: `ws.apply` with rules and the access set, through the object's dispatch. */
async function push(store, set, rules = rulesOf(set)) {
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
    body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at: 1, rules, access: set }),
  });
  const response = await serveWorkspaceStore(store, request);
  assert.equal(response.status, 200);
  return response.json();
}

/** An object that has taken the access set at version 5 (projects/ open to the team) with its parity equal. */
async function ready({ flushDone = true, set = {} } = {}) {
  const object = objectStore({ flushDone });
  const sent = setOf(5, [FOLDER_TEAM], set);
  const pushed = await push(object.store, sent);
  assert.equal(pushed.access.kept, true);
  return { ...object, pushed };
}

/** `ws.write.access` as `serve.js` dispatches it: the body's status and JSON. */
async function write(store, fields, now = 4) {
  const response = await serveWrites(store, "ws.write.access", { workspaceId: WS, ...fields }, now);
  return { status: response.status, body: await response.json() };
}

const planRule = (visibility) => ({ path: "projects/plan.md", visibility });

test("the fixture's parity is equal for both audiences before any write", async () => {
  const { pushed } = await ready();
  assert.equal(pushed.access.parity.audiences.member.equal, true);
  assert.equal(pushed.access.parity.audiences.guest.equal, true);
});

test("NOT_READY with no access set held: nothing is written or queued", async () => {
  const { store, mirror, counts } = objectStore();
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER }), { status: 200, body: { ok: false, code: "NOT_READY" } });
  assert.equal(mirror.count(), 0);
  assert.equal(counts.flushes, 0);
  assert.equal(store.rows.rules("member"), null);
});

test("NOT_READY when the last parity check was not equal, and the rules held are not changed", async () => {
  const { store, mirror, pushed } = await (async () => {
    const object = objectStore();
    const sent = setOf(5, [FOLDER_TEAM]);
    const rules = rulesOf(sent);
    rules.member.folders[0].visibility = "private"; // not what the rows render to for a member
    const answer = await push(object.store, sent, rules);
    return { ...object, pushed: answer };
  })();
  assert.equal(pushed.access.parity.audiences.member.equal, false);
  const before = store.rows.rules("member");
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER }), { status: 200, body: { ok: false, code: "NOT_READY" } });
  assert.equal(mirror.count(), 0);
  assert.equal(store.access.version(), 5);
  assert.deepEqual(store.rows.rules("member"), before);
});

test("NOT_READY while a chunked move is part way", async () => {
  const { store, mirror } = await ready({ set: { moving: 1 } });
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER }), { status: 200, body: { ok: false, code: "NOT_READY" } });
  assert.equal(mirror.count(), 0);
});

test("the owner makes a note private: version minted, rules kept, change queued as a narrowing, answered at once", async () => {
  const { store, mirror, counts } = await ready();
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER }, 4), { status: 200, body: { ok: true, version: 6 } });
  assert.equal(store.access.version(), 6);
  assert.equal(store.access.minted(), 6);
  assert.deepEqual(store.rows.rules("member").notes, [planRule("private")]);
  assert.equal(store.rows.rules("member").accessVersion, 6);
  assert.equal(store.rows.rules("guest").accessVersion, 6);
  const queued = mirror.pending();
  assert.equal(queued.length, 1);
  assert.equal(queued[0].change.op, "access");
  assert.equal(queued[0].change.record.base, "private");
  assert.equal(queued[0].change.record.baseVersion, 5);
  assert.equal(queued[0].change.record.version, 6);
  assert.equal(queued[0].change.record.narrowing, true, "a narrowing says so in the record the mirror applies");
  assert.equal(queued[0].change.objectAt, 6);
  assert.equal(counts.flushes, 0, "a narrowing is not held for the mirror");
  assert.equal(counts.soon, 1, "its change is handed to the mirror soon");
});

test("the version is the clock when the clock is ahead of the held version", async () => {
  const { store } = await ready();
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER }, 1000), { status: 200, body: { ok: true, version: 1000 } });
  assert.equal(store.access.version(), 1000);
});

test("a narrowing answers ok at once even when the mirror is behind (flushMirror would answer done:false); the change stays queued and the rules are the new ones", async () => {
  const { store, mirror, counts } = await ready({ flushDone: false });
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER }), { status: 200, body: { ok: true, version: 6 } });
  assert.equal(counts.flushes, 0, "no flush before the answer");
  assert.equal(counts.soon, 1);
  assert.equal(mirror.count(), 1, "the change stays queued");
  assert.equal(mirror.pending()[0].change.record.narrowing, true);
  assert.deepEqual(store.rows.rules("member").notes, [planRule("private")]);
  assert.equal(store.rows.rules("member").accessVersion, 6);
});

test("a widening (private to team) is queued with narrowing false, calls mirrorSoon and never flushes", async () => {
  const { store, counts, mirror } = await ready();
  await write(store, { path: "projects/plan.md", base: "private", actor: OWNER });
  const flushesBefore = counts.flushes;
  const soonBefore = counts.soon;
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "team", actor: OWNER }, 7), { status: 200, body: { ok: true, version: 7 } });
  assert.equal(counts.flushes, flushesBefore, "no flush before the answer");
  assert.equal(counts.soon, soonBefore + 1);
  assert.equal(mirror.pending()[1].change.record.narrowing, false);
  assert.deepEqual(store.rows.rules("member").notes, [planRule("team")]);
});

test("a widening by adding a grantee is queued with narrowing false and never flushes", async () => {
  const { store, counts, mirror } = await ready();
  await write(store, { path: "projects/plan.md", base: "private", actor: OWNER });
  const flushesBefore = counts.flushes;
  const soonBefore = counts.soon;
  assert.deepEqual(await write(store, { path: "projects/plan.md", grantees: [U], mode: "add", actor: OWNER }, 7), { status: 200, body: { ok: true, version: 7 } });
  assert.equal(counts.flushes, flushesBefore);
  assert.equal(counts.soon, soonBefore + 1);
  assert.equal(mirror.pending()[1].change.record.narrowing, false);
});

test("an editor may change a base but not the list; a member may change nothing", async () => {
  const { store, mirror } = await ready();
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: EDITOR }), { status: 200, body: { ok: true, version: 6 } });
  assert.deepEqual(await write(store, { path: "projects/plan.md", grantees: [U], actor: EDITOR }), { status: 200, body: { ok: false, code: "FORBIDDEN" } });
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "inherit", actor: EDITOR }), { status: 200, body: { ok: false, code: "FORBIDDEN" } });
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "team", actor: MEMBER }), { status: 200, body: { ok: false, code: "FORBIDDEN" } });
  assert.deepEqual(await write(store, { path: "projects/plan.md", grantees: [U], actor: MEMBER }), { status: 200, body: { ok: false, code: "FORBIDDEN" } });
  assert.equal(mirror.count(), 1, "only the editor's base change landed");
  assert.equal(store.access.version(), 6);
});

test("an owner's list change is taken, and the grantee's rule carries the row token", async () => {
  const { store } = await ready();
  assert.deepEqual(await write(store, { path: "projects/plan.md", grantees: [U], actor: OWNER }), { status: 200, body: { ok: true, version: 6 } });
  const token = `@#${PLAN}`;
  assert.deepEqual(store.rows.rules("member").notes, [planRule(token)]);
  assert.deepEqual(store.rows.rules("guest").notes, [planRule(token)]);
});

test("mode add merges with the held grantees and keeps the base; the email is kept lower-case", async () => {
  const { store } = await ready();
  await write(store, { path: "projects/plan.md", base: "private", grantees: [U], actor: OWNER });
  assert.deepEqual(
    await write(store, { path: "projects/plan.md", grantees: [{ kind: "email", id: "Ana@Example.test", role: "edit" }], mode: "add", actor: OWNER }),
    { status: 200, body: { ok: true, version: 7 } },
  );
  const held = store.access.set().rows.find((row) => row.token === PLAN);
  assert.equal(held.base, "private");
  // Both written by the owner, who is kept as each grant's writer (`grantedBy`), at the time of each write.
  assert.deepEqual(held.grantees, [
    { ...U, grantedBy: OWNER.userId, grantedAt: 4 },
    { kind: "email", id: "ana@example.test", role: "edit", grantedBy: OWNER.userId, grantedAt: 4 },
  ]);
});

test("a list of 100 takes nobody more, added or given whole, and nothing is queued", async () => {
  const { store, mirror } = await ready();
  const people = Array.from({ length: 100 }, (_, n) => ({ kind: "email", id: `person${n}@example.test`, role: "view" }));
  assert.equal((await write(store, { path: "projects/plan.md", grantees: people, actor: OWNER })).body.ok, true);
  const queued = mirror.count();
  assert.equal((await write(store, { path: "projects/plan.md", grantees: [U], mode: "add", actor: OWNER })).status, 422);
  assert.equal((await write(store, { path: "projects/plan.md", grantees: [...people, U], actor: OWNER })).status, 422);
  assert.equal(mirror.count(), queued);
  assert.equal(store.access.set().rows.find((row) => row.token === PLAN).grantees.length, 100);
});

test("CONFLICT when expectedVersion is not the held one; NO_ROW for a path with no row; nothing queued", async () => {
  const { store, mirror } = await ready();
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER, expectedVersion: 4 }), {
    status: 200,
    body: { ok: false, code: "CONFLICT", version: 5 },
  });
  assert.deepEqual(await write(store, { path: "projects/ghost.md", grantees: [U], actor: OWNER }), { status: 200, body: { ok: false, code: "NO_ROW" } });
  assert.equal(mirror.count(), 0);
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER, expectedVersion: 5 }), { status: 200, body: { ok: true, version: 6 } });
});

test("the sealed chat homes: only the chat homes client may change them; other paths are not sealed", async () => {
  // In a workspace that keeps no homes too (Sayo, 2026-11-30). Sabotage: refuse only where `sealsChats` -> fails.
  const { store, pushed } = await ready({ set: { sealsChats: false } });
  assert.equal(pushed.access.parity.audiences.member.equal, true, "the sealed rendering is the parity's reference");
  const other = { ...OWNER, clientId: "other" };
  assert.deepEqual(await write(store, { path: "tex/groups/x/a.md", base: "private", actor: other }), { status: 200, body: { ok: false, code: "FORBIDDEN" } });
  assert.deepEqual(await write(store, { path: "tex", base: "private", actor: other }), { status: 200, body: { ok: false, code: "FORBIDDEN" } });
  assert.deepEqual(await write(store, { path: "tex/groups/x/a.md", base: "private", actor: { ...OWNER } }), { status: 200, body: { ok: false, code: "FORBIDDEN" } }, "no client id is not the chat homes");
  assert.equal(store.access.version(), 5, "nothing was taken");
  assert.deepEqual(await write(store, { path: "tex/groups/x/a.md", base: "private", actor: { ...OWNER, clientId: "context_chat_homes" } }), {
    status: 200,
    body: { ok: true, version: 6 },
  });
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: { ...OWNER, clientId: "other" } }), { status: 200, body: { ok: true, version: 7 } });
});

test("accounts grants: NOT_FOUND when the workspace does not honour them; NOT_FOUND for an edit role", async () => {
  const off = await ready({ set: { accounts: false } });
  assert.deepEqual(await write(off.store, { path: "projects/plan.md", grantees: [{ kind: "accounts", id: "all", role: "view" }], actor: OWNER }), {
    status: 200,
    body: { ok: false, code: "NOT_FOUND" },
  });
  const on = await ready({ set: { accounts: true } });
  assert.deepEqual(await write(on.store, { path: "projects/plan.md", grantees: [{ kind: "accounts", id: "all", role: "edit" }], actor: OWNER }), {
    status: 200,
    body: { ok: false, code: "NOT_FOUND" },
  });
  assert.deepEqual(await write(on.store, { path: "projects/plan.md", grantees: [{ kind: "accounts", id: "all", role: "view" }], actor: OWNER }), {
    status: 200,
    body: { ok: true, version: 6 },
  });
});

test("a no-op (same base, same list) answers ok with the held version, queues nothing and calls neither flush nor mirrorSoon", async () => {
  const { store, mirror, counts } = await ready();
  await write(store, { path: "projects/plan.md", base: "private", actor: OWNER });
  const flushes = counts.flushes;
  const soon = counts.soon;
  const rulesBefore = store.rows.rules("member");
  assert.deepEqual(await write(store, { path: "projects/plan.md", base: "private", actor: OWNER }), { status: 200, body: { ok: true, version: 6 } });
  assert.deepEqual(await write(store, { path: "projects/plan.md", grantees: [], actor: OWNER }), { status: 200, body: { ok: true, version: 6 } });
  assert.equal(mirror.count(), 1, "the no-op queued nothing; the first change is still queued");
  assert.equal(counts.flushes, flushes, "a no-op never waits for the mirror");
  assert.equal(counts.soon, soon, "the no-op itself hands nothing to the mirror");
  assert.deepEqual(store.rows.rules("member"), rulesBefore);
});

test("a stale push at or below the minted version is not taken; one above it is", async () => {
  const { store } = await ready();
  await write(store, { path: "projects/plan.md", base: "private", actor: OWNER });
  assert.equal(store.access.minted(), 6);

  // Convex's rules and set as they were before the object's write: the pre-write rows at the minted version, then older.
  const atMinted = await push(store, setOf(6, [FOLDER_TEAM]));
  assert.equal(atMinted.access.kept, false);
  assert.equal(atMinted.rules.member.kept, false);
  assert.equal(atMinted.rules.guest.kept, false);
  assert.equal(store.access.version(), 6);
  assert.deepEqual(store.rows.rules("member").notes, [planRule("private")]);

  const older = await push(store, setOf(5, [FOLDER_TEAM]));
  assert.equal(older.access.kept, false);
  assert.equal(older.rules.member.kept, false);
  assert.equal(store.access.version(), 6);
  assert.deepEqual(store.rows.rules("member").notes, [planRule("private")]);
  assert.equal(store.rows.rules("member").accessVersion, 6);

  const newer = await push(store, setOf(7, [FOLDER_TEAM, { token: PLAN, kind: "file", path: "projects/plan.md", base: "private", grantees: [] }]));
  assert.equal(newer.access.kept, true);
  assert.equal(newer.access.parity.audiences.member.equal, true);
  assert.equal(newer.rules.member.kept, true);
  assert.equal(store.access.version(), 7);
  assert.equal(store.rows.rules("member").accessVersion, 7);
  assert.equal(store.access.minted(), 6, "a push does not change what the object minted");
});

test("a revoked grant is in neither audience's rules once it is taken back; taking it back is a narrowing answered without a flush", async () => {
  const { store, counts, mirror } = await ready();
  assert.deepEqual(await write(store, { path: "notes/me.md", base: "private", grantees: [U], actor: OWNER }), { status: 200, body: { ok: true, version: 6 } });
  assert.deepEqual(store.rows.rules("member").notes, [{ path: "notes/me.md", visibility: `@#${ME}` }]);
  assert.deepEqual(store.rows.rules("guest").notes, [{ path: "notes/me.md", visibility: `@#${ME}` }]);
  assert.equal(mirror.pending()[0].change.record.narrowing, true, "granting to a note that was not private before is a narrowing");

  const flushes = counts.flushes;
  assert.deepEqual(await write(store, { path: "notes/me.md", grantees: [], actor: OWNER }), { status: 200, body: { ok: true, version: 7 } });
  assert.equal(counts.flushes, flushes, "taking a grant back is a narrowing: answered without a flush");
  assert.equal(mirror.count(), 2);
  assert.equal(mirror.pending()[1].change.record.narrowing, true);
  assert.deepEqual(mirror.pending()[1].change.record.grantees, []);
  for (const audience of ["member", "guest"]) {
    const rules = store.rows.rules(audience);
    assert.deepEqual(rules.notes, [{ path: "notes/me.md", visibility: "private" }], audience);
    assert.equal(JSON.stringify(rules).includes(`@#${ME}`), false, `${audience}: the taken-back token is in no rule`);
  }
  assert.deepEqual(store.access.set().rows.find((row) => row.token === ME), { token: ME, kind: "file", path: "notes/me.md", base: "private", grantees: [] });
});

test("a base written with a path that differs only by case lands on the note's own row, never as pending (Sayo's chat, 2026-11-16)", async () => {
  const { store } = await ready();
  assert.deepEqual(await write(store, { path: "Projects/Plan.md", base: "private", actor: OWNER }), { status: 200, body: { ok: true, version: 6 } });
  assert.deepEqual(store.rows.rules("member").notes, [planRule("private")], "the real row took the base");
  assert.deepEqual(store.access.set().pending, [], "nothing was kept as pending access for a note that exists");
});

test("an edit grant in the person's Tex folder is refused; a read grant there, and an edit grant in a shared workspace, are not", async () => {
  const { store, mirror } = await ready();
  store.rows.put([{ id: "row-heartbeat", noteId: "0190aaaa-0000-7000-8000-0000000000c1", path: "tex/heartbeat.md", kind: "file", at: 2 }]);
  const edit = { kind: "user", id: "user-u1", role: "edit" };
  for (const path of ["tex", "tex/instructions.md", "TEX/heartbeat.md"]) {
    for (const mode of ["add", "set"]) {
      assert.deepEqual((await write(store, { path, grantees: [edit], mode, actor: OWNER }, 7)).body, { ok: false, code: "FORBIDDEN" }, `${mode} ${path}`);
      assert.deepEqual((await write(store, { path, grantees: [edit], mode, actor: OWNER, workspaceKind: "personal" }, 7)).body, { ok: false, code: "FORBIDDEN" }, `${mode} ${path}, personal`);
    }
  }
  assert.equal(mirror.pending?.()?.length ?? 0, 0, "nothing refused is queued");
  // A folder merely named like it is not the Tex folder.
  assert.equal((await write(store, { path: "texts/a.md", grantees: [edit], mode: "add", actor: OWNER }, 7)).body.code === "FORBIDDEN", false);
  const read = await write(store, { path: "tex/heartbeat.md", grantees: [U], mode: "add", actor: OWNER }, 8);
  assert.equal(read.body.ok, true, `a read grant stays the owner's choice: ${JSON.stringify(read.body)}`);
  assert.equal((await write(store, { path: "tex/heartbeat.md", grantees: [edit], mode: "add", actor: OWNER, workspaceKind: "shared" }, 9)).body.ok, true, "a shared workspace's tex folder is not a person's");
});

test("a team base in the person's Tex folder is refused, pending or not; their history file and a shared workspace's are not", async () => {
  const { store } = await ready();
  store.rows.put([
    { id: "row-heartbeat", noteId: "0190aaaa-0000-7000-8000-0000000000c1", path: "tex/heartbeat.md", kind: "file", at: 2 },
    { id: "row-history", path: "tex/history.ledger.json", kind: "file", at: 2 },
  ]);
  for (const path of ["tex/heartbeat.md", "tex/instructions.md"]) {
    assert.deepEqual((await write(store, { path, base: "team", actor: OWNER }, 7)).body, { ok: false, code: "FORBIDDEN" }, path);
  }
  assert.equal((await write(store, { path: "tex/history.ledger.json", base: "team", actor: OWNER }, 8)).body.ok, true);
  assert.equal((await write(store, { path: "tex/heartbeat.md", base: "team", actor: OWNER, workspaceKind: "shared" }, 9)).body.ok, true);
});

// expectedRow (accessRowFingerprint.cjs; Steve Jobs, t_c1t8, 2026-12-13). Sabotage, confirmed to fail here: drop the
// expectedRow compare in accessWrite.js ((b) fails); drop `body.expectedRow === undefined &&` from the version check ((a) fails).
test("expectedRow (a): a change to another note's row is no CONFLICT for this row", async () => {
  const { store } = await ready();
  await write(store, { path: "projects/plan.md", grantees: [U], actor: OWNER });
  const read = accessRowFingerprint(null, [U]);
  await write(store, { path: "notes/me.md", grantees: [U], actor: OWNER });
  assert.deepEqual((await write(store, { path: "projects/plan.md", grantees: [], actor: OWNER, expectedRow: read, expectedVersion: 6 })).body.ok, true);
});

test("expectedRow (b): a removal on the same row made elsewhere is a CONFLICT; the stale dialog does not add the person back", async () => {
  const { store } = await ready();
  await write(store, { path: "projects/plan.md", grantees: [U], actor: OWNER });
  const stale = accessRowFingerprint(null, [U]);
  await write(store, { path: "projects/plan.md", grantees: [], actor: OWNER });
  const answer = await write(store, { path: "projects/plan.md", grantees: [U], actor: OWNER, expectedRow: stale });
  assert.equal(answer.body.code, "CONFLICT");
  assert.equal(answer.body.row, accessRowFingerprint(null, []));
  assert.deepEqual(store.access.set().rows.find((row) => row.token === PLAN)?.grantees ?? [], []);
});

test("expectedRow (c): a caller with only expectedVersion is judged as before; a role change alone changes the fingerprint", async () => {
  const { store } = await ready();
  await write(store, { path: "notes/me.md", grantees: [U], actor: OWNER });
  assert.equal((await write(store, { path: "projects/plan.md", grantees: [U], actor: OWNER, expectedVersion: 5 })).body.code, "CONFLICT");
  assert.notEqual(accessRowFingerprint(null, [U]), accessRowFingerprint(null, [{ ...U, role: "edit" }]));
  assert.notEqual(accessRowFingerprint("private", [U]), accessRowFingerprint(null, [U]));
});

test("expectedRow on a path with no row yet: a pending base set elsewhere is a CONFLICT for a stale dialog; a fresh one is taken", async () => {
  const { store } = await ready();
  const empty = accessRowFingerprint(null, []);
  assert.equal((await write(store, { path: "projects/new.md", base: "private", actor: OWNER, expectedRow: empty })).body.ok, true);
  const stale = await write(store, { path: "projects/new.md", base: "team", actor: OWNER, expectedRow: empty });
  assert.equal(stale.body.code, "CONFLICT");
  assert.equal(stale.body.row, accessRowFingerprint("private", []));
  assert.equal(store.access.set().pending.find((entry) => entry.path === "projects/new.md").base, "private");
  assert.equal((await write(store, { path: "projects/new.md", base: "team", actor: OWNER, expectedRow: accessRowFingerprint("private", []) })).body.ok, true);
});

// Who wrote each person's grant (`grantedBy`, SUPA-93 step 2): carried in with the control plane's set, kept through
// the object's own writes, sent on to the mirror for the grants a write changed, and never to the share list. Sabotage, confirmed to fail here:
// `checkGrantee` dropping `grantedBy` (the held-set and kept-writer assertions fail), `withGranters` taking the held
// writer for a changed role (the role-change assertion fails), and `grantOf` passing the held grantees through (the
// share-list assertion fails).
const GRANTED = { ...U, grantedBy: "user-sharer" };
const MAILED = { kind: "email", id: "guest@example.test", role: "view", grantedBy: "user-sharer" };
const PLAN_GRANTED = { token: PLAN, kind: "file", path: "projects/plan.md", base: null, grantees: [GRANTED, MAILED] };

const heldPlan = (store) => store.access.set().rows.find((row) => row.token === PLAN);

test("a pushed set keeps who wrote each person's grant, says it carries granters, and renders the same rules", async () => {
  const { store, pushed } = await ready({ set: { rows: [FOLDER_TEAM, PLAN_GRANTED], granters: true } });
  assert.equal(pushed.access.parity.audiences.member.equal, true, "who wrote a grant changes no rule");
  assert.equal(pushed.access.parity.audiences.guest.equal, true);
  assert.equal(store.access.set().granters, true);
  assert.deepEqual(heldPlan(store).grantees, [GRANTED, MAILED]);
});

test("a set that does not say it carries granters is held as carrying none", async () => {
  const { store } = await ready({ set: { rows: [FOLDER_TEAM, PLAN_GRANTED] } });
  assert.equal(store.access.set().granters, false);
});

test("a writer on a group grant is dropped; a malformed writer on a person's grant refuses the set", async () => {
  const group = { kind: "group", id: "group-1", role: "view", grantedBy: "user-sharer" };
  const { store } = await ready({ set: { rows: [FOLDER_TEAM, { ...PLAN_GRANTED, grantees: [group] }], granters: true } });
  assert.deepEqual(heldPlan(store).grantees, [{ kind: "group", id: "group-1", role: "view" }]);
  const bad = setOf(7, [FOLDER_TEAM, { ...PLAN_GRANTED, grantees: [{ ...U, grantedBy: 42 }] }], { granters: true });
  const answer = await push(store, bad);
  assert.notEqual(answer.access?.kept, true, "a malformed set is never half kept");
  assert.equal(store.access.version(), 5);
});

test("the object's own write keeps each held writer, names the actor for a new or changed grant, and tells the mirror of those alone", async () => {
  const { store, mirror } = await ready({ set: { rows: [FOLDER_TEAM, PLAN_GRANTED], granters: true } });
  const NEW = { kind: "user", id: "user-new", role: "view" };
  assert.deepEqual(await write(store, { path: "projects/plan.md", mode: "add", grantees: [NEW, { ...MAILED, role: "edit", grantedBy: "user-forged" }], actor: OWNER }), {
    status: 200,
    body: { ok: true, version: 6 },
  });
  const held = new Map(heldPlan(store).grantees.map((grantee) => [grantee.id, grantee]));
  assert.equal(held.get(U.id).grantedBy, "user-sharer", "a grant left as it was keeps who wrote it");
  assert.equal(held.get(NEW.id).grantedBy, OWNER.userId, "a new grant was written by the actor");
  assert.equal(held.get(MAILED.id).grantedBy, OWNER.userId, "a changed role was written by the actor, never by what the caller sent");
  assert.equal(store.access.set().granters, true, "the object's write keeps the set's word on granters");
  const record = mirror.pending()[0].change.record;
  for (const list of [record.grantees, record.removed]) {
    for (const grantee of list) assert.deepEqual(Object.keys(grantee).sort(), ["id", "kind", "role"]);
  }
  assert.deepEqual(record.added, [
    { ...MAILED, role: "edit", grantedBy: OWNER.userId, grantedAt: 4 },
    { ...NEW, grantedBy: OWNER.userId, grantedAt: 4 },
  ]);
});

test("a dated set is held as dated: a grant left as it was keeps its date, and a new or changed one takes this write's", async () => {
  const dated = { ...PLAN_GRANTED, grantees: [{ ...GRANTED, grantedAt: 1 }, { ...MAILED, grantedAt: 2 }] };
  const { store } = await ready({ set: { rows: [FOLDER_TEAM, dated], granters: true, dated: true } });
  assert.equal(store.access.set().dated, true);
  assert.deepEqual(heldPlan(store).grantees, dated.grantees);
  await write(store, { path: "projects/plan.md", mode: "add", grantees: [{ ...MAILED, role: "edit", grantedAt: 1 }], actor: OWNER });
  const held = new Map(heldPlan(store).grantees.map((grantee) => [grantee.id, grantee]));
  assert.equal(held.get(U.id).grantedAt, 1, "left as it was");
  assert.equal(held.get(MAILED.id).grantedAt, 4, "a changed role, never at the time the caller sent");
  assert.equal(store.access.set().dated, true, "the object's write keeps the set's word on dates");
});

test("a set that does not say it is dated is held as undated, and no date is made up for a grant without one", async () => {
  const { store } = await ready({ set: { rows: [FOLDER_TEAM, PLAN_GRANTED], granters: true } });
  await write(store, { path: "projects/plan.md", mode: "add", grantees: [{ kind: "user", id: "user-new", role: "view" }], actor: OWNER });
  assert.equal(store.access.set().dated, false);
  assert.equal("grantedAt" in heldPlan(store).grantees.find((grantee) => grantee.id === U.id), false);
});

test("a malformed date on a person's grant refuses the set; one on a group grant is dropped", async () => {
  const group = { kind: "group", id: "group-1", role: "view", grantedAt: 5 };
  const { store } = await ready({ set: { rows: [FOLDER_TEAM, { ...PLAN_GRANTED, grantees: [group] }], dated: true } });
  assert.deepEqual(heldPlan(store).grantees, [{ kind: "group", id: "group-1", role: "view" }]);
  for (const grantedAt of ["5", 0, -1]) {
    const answer = await push(store, setOf(7, [FOLDER_TEAM, { ...PLAN_GRANTED, grantees: [{ ...U, grantedAt }] }], { dated: true }));
    assert.notEqual(answer.access?.kept, true, String(grantedAt));
  }
  assert.equal(store.access.version(), 5);
});

test("a grant with no actor account names no writer", async () => {
  const { store } = await ready({ set: { rows: [FOLDER_TEAM, PLAN_GRANTED], granters: true } });
  const NEW = { kind: "user", id: "user-new", role: "view" };
  await write(store, { path: "projects/plan.md", mode: "add", grantees: [NEW], actor: { role: "owner" } });
  const added = heldPlan(store).grantees.find((grantee) => grantee.id === NEW.id);
  assert.deepEqual(added, { ...NEW, grantedAt: 4 });
});

test("the share list shows who and the role, never who wrote a grant", async () => {
  const { store } = await ready({ set: { rows: [FOLDER_TEAM, PLAN_GRANTED], granters: true } });
  store.rows.setHome("object");
  const answer = await shareCall(store, "ws.share.list", { path: "projects/plan.md" }).json();
  assert.deepEqual(answer.own.grantees, [U, { kind: "email", id: MAILED.id, role: "view" }]);
});
