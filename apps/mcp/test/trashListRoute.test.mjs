// The console's Trash list through the gateway's front door, from the workspace object (`live/trashListRoute.js`).
//
// The object answers the list from its own rows (`workspaceStore/trashList.js`): each stamp folder under
// `.context/trash`, what it holds, who moved it (`workspaceStore/trashMovers.js`), soonest erased first, 200 at most.
// The gateway judges every item again with the rules as they stood when it was trashed, and answers the caller's own
// `byYou`. These cases send the request the app sends and check what the caller may see, never more.
//
// Sabotage, each run alone and reverted, with the cases that failed (run on this branch):
//  1. `canSee` removed from the object's list (`trashList.js`): "the object names only what the reader may see" fails.
//     The gateway's own judgement catches the same leak in the front-door cases, so those stay green: that is by design.
//  2. The object's home check removed (`serve.js` `ws.trash.list`): "the object answers no list for a workspace whose
//     notes are not on it, or for a guest" fails. The gateway's home check alone keeps the front-door cases green.
//  3. The object's audience check removed (`serve.js`): the same guest case fails (guest rules are held there).
//  4. The gateway's own `canSee` removed (`trashListRoute.js`): "the gateway judges each item again..." fails.
//  5. The mover record dropped from the trash write (`treeWrites.js`): "a just-trashed note is listed, and the person
//     who trashed it sees it as theirs" and "a private note trashed by its owner..." fail.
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
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { PRE_PARSED_RULES, PrivacyOverrides, READS_AS_GUEST } from "../src/privacy/engine.js";
import { trashMovers } from "../src/workspaceStore/trashMovers.js";
import { LIST_MAX_ITEMS, TRASH_LIST_PATH, handleTrashList } from "../src/live/trashListRoute.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";
import { createWorkerCtx } from "./workerCtx.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

const DAY = 24 * 60 * 60 * 1000;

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
        const bodies = texObjects(sql);
        const store = {
          sql,
          objects: bodies,
          facts: workspaceFacts(sql, bodies),
          rows: workspaceRows(sql),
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
// Folder `areas` is team; one note in it is private; `tex/groups` is a sealed chat home (what Tex's group chats keep).
const RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [
    { prefix: "areas", visibility: "team" },
    { prefix: "tex/groups", visibility: "@#sealed-chats" },
  ],
  notes: [{ path: "areas/secret.md", visibility: "private" }],
};

function answerFor(workspaceId, notesHome) {
  return {
    binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-folders.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome, notesBackfilledAt: 1, status: "active" },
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

const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const stampOf = (at) => new Date(at).toISOString().replace(/[:.]/g, "-");

/**
 * One person's own workspace on its object: an owner connection holding `context:private` (the owner's private
 * scope), and a second connection of the same person without it (their team scope).
 */
async function workspace(ns, env, { pwid, user, slug, notes, notesHome = "object" }) {
  const token = objectToken("access", pwid, "a".repeat(43));
  const team = objectToken("access", pwid, "b".repeat(43));
  const access = workspaceClient(env, pwid).access;
  await access.pin(user);
  await access.reach.put([{ workspaceId: pwid, slug, kind: "personal", role: "owner", groups: [], at: 1 }]);
  const base = { clientId: "context-console", clientName: "Context", workspaceId: pwid, status: "active", at: 1 };
  await access.connections.put([
    { ...base, grantId: `g-${pwid}`, scopes: [SCOPE_READ, SCOPE_WRITE, "context:private"], tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000 },
    { ...base, grantId: `t-${pwid}`, scopes: [SCOPE_READ, SCOPE_WRITE], tokenHash: await sha256Hex(team), refreshHash: await sha256Hex(`${team}r`), expiresAt: Date.now() + 3_600_000 },
  ]);
  await access.setHome(ACCESS_HOMES.OBJECT);
  const client = workspaceClient(env, pwid);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${pwid}`));
  object.store.rows.pinWorkspace(pwid);
  const rows = [{ id: `d-areas-${pwid}`, path: "areas", kind: "folder", at: 1 }];
  let n = 0;
  for (const [path, text] of Object.entries(notes)) {
    n += 1;
    const noteId = id(n + (slug === "alice" ? 0 : 100));
    rows.push({ id: `f-${pwid}-${n}`, path, kind: "file", at: n + 1, storageKey: `notes/${noteId}.md`, noteId, etag: `e-${pwid}-${n}` });
    await object.store.objects.put(`notes/${noteId}.md`, text);
  }
  object.store.rows.put(rows);
  object.store.rows.putRules(RULES);
  object.store.members.put("members", [{ userId: user, personalWorkspaceId: pwid, role: "owner", groups: [], at: 1 }]);
  object.store.members.setHome("object");
  object.store.rows.markBackfilled(1);
  object.store.binding.put({ sealed: await sealBinding(answerFor(pwid, notesHome), { secret: SECRET, workspaceId: pwid }), at: Date.now(), epoch: object.store.binding.get().epoch });
  return { token, team, object, pwid, user, slug };
}

const ALICE_NOTES = {
  "areas/money.md": "---\nstatus: active\n---\n# Money\n",
  "areas/secret.md": "---\nstatus: hidden\n---\n# Secret\n\nNot for members.\n",
  "areas/health.md": "# Health\n",
};

async function world() {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const alice = await workspace(ns, env, { pwid: "pAlice", user: "uAlice", slug: "alice", notes: ALICE_NOTES });
  return { ns, env, alice };
}

/** One call through the front door, as the console sends it. */
async function call(w, token, path, body, { method = "POST", prefix = "/@alice" } = {}) {
  const response = await worker.fetch(
    new Request(`https://gateway.test${prefix}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    w.env,
    createWorkerCtx(),
  );
  const text = await response.text();
  return { status: response.status, body: text === "" ? null : JSON.parse(text) };
}

const list = (w, token) => call(w, token, TRASH_LIST_PATH, {});
const names = (answer) => answer.items.map((item) => item.path);

/**
 * Puts trash stamp folders straight into the object's rows, as a trash left them: `files` are paths relative to the
 * stamp folder. Each stamp is `at` ms; the rows carry the trashed notes' own ids and bytes keys.
 */
function seedTrash(w, stamps) {
  const rows = [];
  let n = 0;
  for (const { at, files } of stamps) {
    const folder = `.context/trash/${stampOf(at)}`;
    rows.push({ id: `s-${at}`, path: folder, kind: "folder", at });
    for (const path of files) {
      n += 1;
      const noteId = id(5_000 + n);
      rows.push({ id: `sf-${at}-${n}`, path: `${folder}/${path}`, kind: "file", at, storageKey: `notes/${noteId}.md`, noteId, etag: `se-${n}` });
    }
  }
  for (let at = 0; at < rows.length; at += 1_000) w.alice.object.store.rows.put(rows.slice(at, at + 1_000));
}

test("the route's address is never read as a workspace name", { skip }, async () => {
  const { splitWorkspacePath } = await import("../src/workspacePath.js");
  assert.deepEqual(splitWorkspacePath(TRASH_LIST_PATH), { slug: null, path: TRASH_LIST_PATH });
});

test("a just-trashed note is listed, and the person who trashed it sees it as theirs", { skip }, async () => {
  const w = await world();
  const before = Date.now();
  const trashed = await call(w, w.alice.token, "/files/trash", { path: "areas/money.md" });
  assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
  const answer = await list(w, w.alice.token);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.kind, "trashList");
  assert.equal(answer.body.keepDays, 30);
  assert.equal(answer.body.more, false);
  assert.equal(answer.body.items.length, 1, JSON.stringify(answer.body));
  const [item] = answer.body.items;
  assert.equal(item.trash, trashed.body.to);
  assert.equal(item.path, "areas/money.md");
  assert.equal(item.kind, "file");
  assert.equal(item.notes, 1);
  assert.equal(item.byYou, true);
  assert.equal(item.byName, null);
  assert.ok(item.at >= before - 1_000 && item.at <= Date.now() + 1_000, String(item.at));
  assert.equal(item.eraseAt, item.at + 30 * DAY);
  assert.equal(Object.hasOwn(item, "by"), false, "the mover's id is never sent to the app");
  assert.ok(w.ns.ops.includes("ws.trash.list"), w.ns.ops.join(", "));
});

test("a note restored through the route leaves the list", { skip }, async () => {
  const w = await world();
  const trashed = await call(w, w.alice.token, "/files/trash", { path: "areas/money.md" });
  assert.equal(trashed.status, 200);
  const restored = await call(w, w.alice.token, "/files/restore", { from: trashed.body.to, to: "areas/money.md" });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.deepEqual(names(await list(w, w.alice.token).then((r) => r.body)), []);
});

test("a private note trashed by its owner is hidden from a team-scope session and shown to the owner", { skip }, async () => {
  const w = await world();
  const trashed = await call(w, w.alice.token, "/files/trash", { path: "areas/secret.md" });
  assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
  const asTeam = await list(w, w.alice.team);
  assert.equal(asTeam.status, 200, JSON.stringify(asTeam.body));
  assert.ok(!JSON.stringify(asTeam.body).includes("secret"), JSON.stringify(asTeam.body));
  const asOwner = await list(w, w.alice.token);
  assert.deepEqual(names(asOwner.body), ["areas/secret.md"]);
  assert.equal(asOwner.body.items[0].byYou, true);
});

test("a note in a sealed chat home stays hidden from every session that holds no token for it", { skip }, async () => {
  const w = await world();
  seedTrash(w, [{ at: Date.UTC(2026, 10, 20, 9), files: ["tex/groups/abc/a.md"] }]);
  for (const token of [w.alice.token, w.alice.team]) {
    const answer = await list(w, token);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.deepEqual(answer.body.items, [], JSON.stringify(answer.body));
  }
});

test("trash is listed soonest erased first, oldest stamp first, each with its own erase date", { skip }, async () => {
  const w = await world();
  const day = (d) => Date.UTC(2026, 10, d, 12);
  seedTrash(w, [
    { at: day(10), files: ["areas/c.md"] },
    { at: day(5), files: ["areas/a.md"] },
    { at: day(7), files: ["areas/b.md"] },
  ]);
  const answer = await list(w, w.alice.token);
  assert.deepEqual(names(answer.body), ["areas/a.md", "areas/b.md", "areas/c.md"]);
  assert.deepEqual(answer.body.items.map((item) => item.eraseAt), [day(5) + 30 * DAY, day(7) + 30 * DAY, day(10) + 30 * DAY]);
});

test("a folder trashed as one thing is listed once, with how many notes it holds", { skip }, async () => {
  const w = await world();
  seedTrash(w, [{ at: Date.UTC(2026, 10, 3, 3), files: ["areas/proj/one.md", "areas/proj/two.md", "areas/proj/deep/three.md"] }]);
  const [item] = (await list(w, w.alice.token)).body.items;
  assert.equal(item.kind, "folder");
  assert.equal(item.path, "areas/proj");
  assert.equal(item.trash, `.context/trash/${stampOf(Date.UTC(2026, 10, 3, 3))}/areas/proj`);
  assert.equal(item.notes, 3);
});

test("a trashed folder holding one note is listed as the folder the trash recorded, not as its note", { skip }, async () => {
  const w = await world();
  const at = Date.UTC(2026, 10, 4, 4);
  seedTrash(w, [{ at, files: ["areas/solo/only.md"] }]);
  const folder = `.context/trash/${stampOf(at)}`;
  w.alice.object.store.rows.put([{ id: `sd-${at}`, path: `${folder}/areas/solo`, kind: "folder", at }]);
  // Read from its files alone, it is the note; the trash's own record names the folder.
  assert.deepEqual(names((await list(w, w.alice.token)).body), ["areas/solo/only.md"]);
  trashMovers(w.alice.object.store.sql).put(folder, { trash: `${folder}/areas/solo`, userId: "uAlice" });
  const [item] = (await list(w, w.alice.token)).body.items;
  assert.equal(item.kind, "folder");
  assert.equal(item.path, "areas/solo");
  assert.equal(item.trash, `${folder}/areas/solo`);
  assert.equal(item.notes, 1);
  assert.equal(item.byYou, true);
});

test("an erased trash leaves the list", { skip }, async () => {
  const w = await world();
  const trashed = await call(w, w.alice.token, "/files/trash", { path: "areas/money.md" });
  const stamp = trashed.body.to.split("/").slice(0, 3).join("/");
  await workspaceClient(w.env, w.alice.pwid).write.erase({ path: stamp });
  assert.deepEqual((await list(w, w.alice.token)).body.items, []);
});

test("a workspace whose notes are not in its object is refused before the object is asked", { skip }, async () => {
  // The home is judged before any call goes out, for a workspace not yet on its object (bucket, dual) and for no store.
  for (const home of ["bucket", "dual", null]) {
    const { store, asked } = handlerStore([{ trash: ".context/trash/s/a.md", path: "a.md" }], { home });
    const response = await handleTrashList(request({}), store, TEAM);
    assert.deepEqual([response.status, await response.json()], [409, { error: "not_object" }], String(home));
    assert.equal(asked.list, 0, String(home));
  }
});

test("a guest is given an empty list, and the object is never asked: the trash is the members' own", { skip }, async () => {
  const { store, asked } = handlerStore([{ trash: ".context/trash/s/a.md", path: "a.md" }], { names: [READS_AS_GUEST] });
  const response = await handleTrashList(request({}), store, TEAM);
  assert.deepEqual([response.status, await response.json()], [200, { kind: "trashList", items: [], more: false, keepDays: 30 }]);
  assert.equal(asked.list, 0);
});

test("the gateway judges each item again: a note its rules hold back is dropped, whatever the object said", { skip }, async () => {
  const stamp = ".context/trash/2026-11-03T03-00-00-000Z";
  const { store } = handlerStore(
    [
      { trash: `${stamp}/areas/a.md`, path: "areas/a.md", kind: "file", at: 1, eraseAt: 2, by: null, notes: 1 },
      { trash: `${stamp}/areas/secret.md`, path: "areas/secret.md", kind: "file", at: 1, eraseAt: 2, by: null, notes: 1 },
    ],
    { overrides: [["areas/secret.md", "private"]] },
  );
  const body = await (await handleTrashList(request({}), store, TEAM)).json();
  assert.deepEqual(body.items.map((item) => item.path), ["areas/a.md"]);
});

test("byYou is the session's own person, and a trash with no mover on record is not theirs", { skip }, async () => {
  const stamp = ".context/trash/2026-11-03T03-00-00-000Z";
  const row = (by, n) => ({ trash: `${stamp}/areas/${n}.md`, path: `areas/${n}.md`, kind: "file", at: n, eraseAt: n + 1, by, notes: 1 });
  const { store } = handlerStore([row("uMe", "mine"), row("uOther", "theirs"), row(null, "unknown")]);
  const body = await (await handleTrashList(request({}), store, TEAM)).json();
  assert.deepEqual(body.items.map((item) => [item.path, item.byYou, item.byName]), [
    ["areas/mine.md", true, null],
    ["areas/theirs.md", false, null],
    ["areas/unknown.md", false, null],
  ]);
  assert.ok(!JSON.stringify(body).includes("uOther"), "another person's id leaked");
});

test("a list longer than 200 trashed things says more, and never sends more than 200", { skip }, async () => {
  const w = await world();
  const base = Date.UTC(2026, 10, 1);
  const stamps = (count) => Array.from({ length: count }, (_, i) => ({ at: base + i * 1_000, files: [`areas/n${i}.md`] }));
  seedTrash(w, stamps(LIST_MAX_ITEMS));
  const full = (await list(w, w.alice.token)).body;
  assert.equal(full.items.length, LIST_MAX_ITEMS);
  assert.equal(full.more, false);
  seedTrash(w, [{ at: base + LIST_MAX_ITEMS * 1_000, files: ["areas/extra.md"] }]);
  const over = (await list(w, w.alice.token)).body;
  assert.equal(over.items.length, LIST_MAX_ITEMS);
  assert.equal(over.more, true);
  assert.equal(over.items[0].path, "areas/n0.md", "soonest erased first");
});

test("the route takes an empty body, and only that", { skip }, async () => {
  const w = await world();
  for (const body of [{ folder: "areas" }, { scope: "private" }, { userId: "uOther" }, ["x"], null]) {
    const answer = await call(w, w.alice.token, TRASH_LIST_PATH, body);
    assert.equal(answer.status, 400, JSON.stringify(body));
  }
  const oversize = await call(w, w.alice.token, TRASH_LIST_PATH, { pad: "x".repeat(2_000) });
  assert.equal(oversize.status, 400);
  const get = await call(w, w.alice.token, TRASH_LIST_PATH, undefined, { method: "GET" });
  assert.equal(get.status, 405);
});

/** The handler alone, over a store whose object answers `items` for the list. */
function handlerStore(items, { home = "object", names = [], overrides = [], more = false, behind = false, answer = null } = {}) {
  const asked = { list: 0 };
  const client = {
    trash: {
      list: async () => {
        asked.list += 1;
        return answer ?? { served: true, items, more };
      },
    },
  };
  const privacy = new PrivacyOverrides();
  for (const [path, vis] of overrides) privacy.set(path, vis);
  return {
    asked,
    store: {
      objectReading: { client, home, behind, scope: "team", names, workspaceId: "w1" },
      get: async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules: [{ prefix: "areas", vis: "team" }], overrides: privacy } } : null),
    },
  };
}

const request = (body, method = "POST") =>
  new Request(`https://gateway.test${TRASH_LIST_PATH}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const TEAM = { scope: "team", scopes: [SCOPE_READ], grantedGroups: new Set(), actorUserId: "uMe" };

test("the handler: a session without read access is refused before anything is asked", async () => {
  const { store, asked } = handlerStore([]);
  const response = await handleTrashList(request({}), store, { ...TEAM, scopes: [] });
  assert.equal(response.status, 403);
  assert.equal(asked.list, 0);
});

test("the handler: an object behind on a change, or an answer it did not serve, hands the list to the control plane", async () => {
  const behind = handlerStore([], { behind: true });
  assert.equal((await handleTrashList(request({}), behind.store, TEAM)).status, 409);
  assert.equal(behind.asked.list, 0);
  const settled = handlerStore([], { answer: { served: true, items: [], more: false, behind: true } });
  assert.equal((await handleTrashList(request({}), settled.store, TEAM)).status, 409);
  const unserved = handlerStore([], { answer: { served: false } });
  assert.equal((await handleTrashList(request({}), unserved.store, TEAM)).status, 409);
});

test("the handler: rules that are not loaded answer 503, and a client failure answers 503", async () => {
  const { store } = handlerStore([]);
  store.get = async () => null;
  assert.equal((await handleTrashList(request({}), store, TEAM)).status, 503);
  const failing = handlerStore([]);
  failing.store.objectReading.client.trash.list = async () => {
    throw new Error("object unreachable");
  };
  assert.equal((await handleTrashList(request({}), failing.store, TEAM)).status, 503);
});

test("the handler: `more` is carried through, and an object-less store is not served", async () => {
  const more = handlerStore([], { more: true });
  assert.equal((await (await handleTrashList(request({}), more.store, TEAM)).json()).more, true);
  assert.equal((await handleTrashList(request({}), {}, TEAM)).status, 409);
});

// The object's own answer, through its real client and without the gateway's second judgement: what the object
// names to a reader, and when it names nothing at all.
test("the object names only what the reader may see: a private note is not in its answer for a team reader", { skip }, async () => {
  const w = await world();
  const trashed = await call(w, w.alice.token, "/files/trash", { path: "areas/secret.md" });
  assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
  const client = workspaceClient(w.env, w.alice.pwid);
  const team = await client.trash.list({ scope: "team", groups: [], audience: "member", userId: w.alice.user });
  assert.equal(team.served, true, JSON.stringify(team));
  assert.deepEqual(team.items, [], JSON.stringify(team));
  const owner = await client.trash.list({ scope: "private", groups: [], audience: "member", userId: w.alice.user });
  assert.deepEqual(owner.items.map((item) => item.path), ["areas/secret.md"]);
  assert.equal(owner.items[0].by, w.alice.user, "the object records who trashed it");
});

test("the object answers no list for a workspace whose notes are not on it, or for a guest", { skip }, async () => {
  const w = await world();
  await call(w, w.alice.token, "/files/trash", { path: "areas/money.md" });
  const client = workspaceClient(w.env, w.alice.pwid);
  // Guest rules held, so a guest's list would be judged and answered were it not refused by audience.
  w.alice.object.store.rows.putRules(RULES, "guest");
  const guest = await client.trash.list({ scope: "team", groups: [], audience: "guest", userId: w.alice.user });
  assert.equal(guest.served, false, JSON.stringify(guest));
  w.alice.object.store.rows.setHome("bucket");
  const bucket = await client.trash.list({ scope: "private", groups: [], audience: "member", userId: w.alice.user });
  assert.equal(bucket.served, false, JSON.stringify(bucket));
  assert.equal(bucket.items, undefined);
});

// Where one trashed note went (`trashedPlace`), for the note's own screen. Sabotage (checked): judge by the live rules
// instead of `rulesOfTrashed` and the setting that went with its note fails; drop its `canSee` and the hidden cases fail; drop the live
// row check and "back" fails; drop `DESC` and the newest case fails.
const placer = (w) => (path, scope, audience = "member") => workspaceClient(w.env, w.alice.pwid).trash.place({ path, scope, groups: [], audience, userId: w.alice.user });

test("where a trashed note went: a teammate is told of a team note, its own setting or its folder's, never of a hidden one", { skip }, async () => {
  const w = await world();
  const place = placer(w);
  const paths = ["areas/money.md", "areas/secret.md"];
  const went = {};
  for (const path of paths) went[path] = (await call(w, w.alice.token, "/files/trash", { path })).body.to;
  for (const path of paths) {
    const { served, place: found } = await place(path, "private");
    assert.equal(served, true);
    assert.equal(found.trash, went[path]);
    assert.equal(found.by, w.alice.user);
    assert.equal(found.eraseAt, found.at + 30 * DAY);
    assert.match(found.key, /^notes\/[^/]+\.md$/);
  }
  assert.equal((await place("areas/money.md", "team")).place.trash, went["areas/money.md"], "the folder's own team setting, inherited");
  assert.deepEqual(await place("areas/secret.md", "team"), { served: true, place: null });
  assert.deepEqual(await place("areas/never.md", "private"), { served: true, place: null });
  assert.deepEqual(await place("areas/x/../money.md", "private"), { served: true, place: null });
  assert.equal((await place("areas/money.md", "team", "guest")).served, false);
});

test("where a trashed note went: inside a trashed folder, a private one stays its owner's", { skip }, async () => {
  const w = await world();
  const place = placer(w);
  const { rows } = w.alice.object.store;
  rows.put([
    { id: "d-proj", path: "areas/proj", kind: "folder", at: 1 },
    ...["open", "closed"].map((name, n) => ({ id: `p-${name}`, path: `areas/proj/${name}.md`, kind: "file", at: 1, storageKey: `notes/${id(700 + n)}.md`, noteId: id(700 + n), etag: `p-${n}` })),
  ]);
  rows.putRules({ ...RULES, etag: "m.2", accessVersion: 2, notes: [...RULES.notes, { path: "areas/proj/closed.md", visibility: "private" }] });
  const trashed = await call(w, w.alice.token, "/files/trash", { path: "areas/proj" });
  assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
  assert.equal((await place("areas/proj/open.md", "team")).place.trash, `${trashed.body.to}/open.md`);
  assert.equal((await place("areas/proj/closed.md", "team")).place, null);
  assert.equal((await place("areas/proj/closed.md", "private")).place.trash, `${trashed.body.to}/closed.md`);
});

test("where a trashed note went: the newest trash, nothing once it is back, and never a sealed chat home", { skip }, async () => {
  const w = await world();
  const place = placer(w);
  const at = [Date.UTC(2026, 10, 3, 3), Date.UTC(2026, 10, 5, 3)];
  seedTrash(w, [{ at: at[1], files: ["areas/twice.md", "areas/money.md"] }, { at: at[0], files: ["areas/twice.md", "tex/groups/abc/a.md"] }]);
  assert.equal((await place("areas/twice.md", "private")).place.at, at[1]);
  assert.equal((await place("areas/money.md", "private")).place, null, "a note lives at that name");
  assert.equal((await place("tex/groups/abc/a.md", "private")).place, null);
  // A setting that went to the trash with its note is what it is judged by, whatever its old folder says.
  assert.equal((await place("areas/twice.md", "team")).place.at, at[1]);
  const trash = `.context/trash/${stampOf(at[1])}/areas/twice.md`;
  w.alice.object.store.rows.putRules({ ...RULES, etag: "m.2", accessVersion: 2, notes: [...RULES.notes, { path: trash, visibility: "private" }] });
  assert.equal((await place("areas/twice.md", "team")).place, null);
  assert.equal((await place("areas/twice.md", "private")).place.trash, trash);
});

test("where a trashed note went: the newest of more trashes than the list reads", { skip }, async () => {
  const w = await world();
  const from = Date.UTC(2026, 10, 3, 3);
  seedTrash(w, Array.from({ length: 1_001 }, (_, n) => ({ at: from + n * 1_000, files: [`areas/n${n}.md`] })));
  for (const n of [0, 1_000]) assert.equal((await placer(w)(`areas/n${n}.md`, "private")).place?.at, from + n * 1_000);
});

// Off Convex (SUPA-93): once Convex's copy of the tree has stopped, the daily emptying asks the object what is due
// (`ws.trash.due`, `dueStampFolder`) instead of reading the copy. Sabotage (checked): drop the date check in
// `dueStampFolder` and the fresh trash is named; drop the home check in `serve.js` and the bucket case is served.
test("the object names the oldest trash past 30 days, then the next, and none that is younger", { skip }, async () => {
  const w = await world();
  const now = Date.now();
  seedTrash(w, [
    { at: now - 2 * DAY, files: ["areas/fresh.md"] },
    { at: now - 31 * DAY, files: ["areas/due.md"] },
    { at: now - 40 * DAY, files: ["areas/older.md", "areas/older-2.md"] },
  ]);
  const client = workspaceClient(w.env, w.alice.pwid);
  const older = `.context/trash/${stampOf(now - 40 * DAY)}`;
  assert.deepEqual(await client.trash.due(), { served: true, folder: older });
  // Erased by the object itself: the next ask names the next one, with no copy in between to catch up.
  while ((await client.write.erase({ path: older })).more === true);
  assert.deepEqual(await client.trash.due(), { served: true, folder: `.context/trash/${stampOf(now - 31 * DAY)}` });
  await client.write.erase({ path: `.context/trash/${stampOf(now - 31 * DAY)}` });
  assert.deepEqual(await client.trash.due(), { served: true, folder: null });
});

test("a note restored from the trash leaves nothing due, though its stamp was old", { skip }, async () => {
  const w = await world();
  const trashed = await call(w, w.alice.token, "/files/trash", { path: "areas/money.md" });
  assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
  const client = workspaceClient(w.env, w.alice.pwid);
  // Thirty-one days on (the object's clock only: the session's token is read at the real time), the trash is due;
  // restored, it is not.
  const in31Days = async () => {
    const realNow = Date.now;
    const later = realNow() + 31 * DAY;
    Date.now = () => later;
    try {
      return await client.trash.due();
    } finally {
      Date.now = realNow;
    }
  };
  assert.deepEqual(await in31Days(), { served: true, folder: trashed.body.to.split("/").slice(0, 3).join("/") });
  const restored = await call(w, w.alice.token, "/files/restore", { from: trashed.body.to, to: "areas/money.md" });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.deepEqual(await in31Days(), { served: true, folder: null });
});

test("a workspace whose notes are not in its object answers nothing due: served false", { skip }, async () => {
  const w = await world();
  seedTrash(w, [{ at: Date.now() - 40 * DAY, files: ["areas/older.md"] }]);
  const client = workspaceClient(w.env, w.alice.pwid);
  await client.setHome("bucket");
  assert.deepEqual(await client.trash.due(), { served: false });
});
