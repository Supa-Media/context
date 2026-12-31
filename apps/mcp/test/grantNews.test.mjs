// A workspace's object telling the people its rows name (src/workspaceStore/grantNews.js), each person's inbox of what
// they were told (grantInbox.js, `grant.inbox.*`), and the list judged again by the workspace (grantView.js
// `ws.grants.list`). Proves: whoever writes the rows, the people named are told, by account and by address in any case,
// and told again when a grant goes; only `user` and `email` grants are told; an object that told nobody yet tells
// everyone, and one whose key moved tells everyone again; a send that fails is owed alone, and sent as it then stands;
// a late entry never brings a grant back; an inbox keeps no address; the control plane's door reaches no inbox; a
// person's object answers only for its own person; and the list names a row only while it names the reader, never a
// blocked person's, a member's, or one held back.
//
// Sabotage, each confirmed to fail here: dropping the trigger on a removed row (the taken-back test), settling a send
// without its `seq` (the change-in-flight test), taking an entry whatever its order (the late test), leaving the inbox
// calls out of the door's GATEWAY_ONLY (the door test), listing without the row's own name (the folder test) and
// without `sees` (the held-back test).
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { texObjects } from "../src/texStore/objects.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { grantInboxes } from "../src/workspaceStore/grantInbox.js";
import { grantNews } from "../src/workspaceStore/grantNews.js";
import { grantListAnswer, grantViewAnswer } from "../src/workspaceStore/grantView.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";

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

// Fake identifiers only.
const ID = (n) => `0199c000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const ANA = { kind: "user", id: "uAna", role: "view", grantedBy: "uOwner", grantedAt: 100 };
const MAILED = { kind: "email", id: "bo@example.test", role: "view", grantedBy: "uOwner", grantedAt: 200 };
const row = (n, grantees, more = {}) => ({ token: ID(n), kind: "file", path: `plans/${n}.md`, base: null, grantees, ...more });
const setOf = (version, rows) => ({ version, rows, pending: [], accounts: false, sealsChats: false, moving: 0, granters: true, dated: true });

/** Every inbox, as the gateway's one namespace gives it. `down(name)`: an object that cannot be reached. */
function world({ secret = "a-made-up-gateway-secret" } = {}) {
  const inboxesHeld = new Map();
  const env = {
    GATEWAY_SECRET: secret,
    down: () => false,
    WORKSPACE_STORE: {
      idFromName: (name) => ({ name }),
      get: ({ name }) => ({
        fetch: async (request, init) => {
          if (env.down(name)) throw new Error("unreachable");
          if (!inboxesHeld.has(name)) inboxesHeld.set(name, durableSql());
          return await serveWorkspaceStore({ sql: inboxesHeld.get(name) }, new Request(request, init));
        },
      }),
    },
  };
  return { env, inboxesHeld };
}

function workspace(env, id = "wOne") {
  const sql = durableSql();
  const clock = { now: 1_000_000 };
  const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), access: workspaceAccess(sql), members: workspaceMembers(sql) };
  store.rows.pinWorkspace(id);
  store.rows.setHome("object");
  store.members.setHome("object");
  store.news = grantNews(sql, { inboxes: grantInboxes(env), workspaceId: () => store.rows.workspaceId(), now: () => clock.now });
  return { store, clock };
}

const told = async (env, who) => (await grantInboxes(env).list(who)).map((entry) => [entry.workspaceId, entry.grants.map((grant) => grant.token)]);

test("whoever is named by account or address is told, and nobody else", { skip }, async () => {
  const { env, inboxesHeld } = world();
  const { store } = workspace(env);
  store.access.put(setOf(1, [row(1, [ANA]), row(2, [ANA, { ...MAILED, id: " Bo@Example.test " }, { kind: "group", id: "g1", role: "view" }, { kind: "members", id: "members", role: "view" }]), row(3, [], { base: "private" })]));
  assert.deepEqual(await store.news.run(), { told: 2, owed: 0 });
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), [["wOne", [ID(1), ID(2)]]]);
  assert.deepEqual(await told(env, { kind: "email", id: "bo@example.test" }), [["wOne", [ID(2)]]]);
  assert.deepEqual(await told(env, { kind: "user", id: "bo@example.test" }), [], "an account and an address are never one inbox");
  // An inbox says nothing of whose it is: not in its name, not in what it keeps.
  assert.equal([...inboxesHeld.keys()].every((name) => /inbox:[0-9a-f]{64}$/.test(name)), true);
  for (const sql of inboxesHeld.values()) {
    assert.doesNotMatch(JSON.stringify(sql.exec("SELECT name FROM sqlite_master").toArray()), /bo@|uAna/);
    const tables = sql.exec("SELECT name FROM sqlite_master WHERE name = 'grant_inbox'").toArray();
    if (tables.length > 0) assert.doesNotMatch(JSON.stringify(sql.exec("SELECT * FROM grant_inbox").toArray()), /bo@|uAna|plans/);
  }
});

test("a grant given or taken back by a write here is told, and nothing is sent when nothing changed", { skip }, async () => {
  const { env } = world();
  const { store, clock } = workspace(env);
  store.access.put(setOf(1, [row(1, [ANA])]));
  await store.news.run();
  assert.equal(store.news.wake(), null, "nobody is owed");
  clock.now += 1;
  store.access.writeRecord(row(2, [ANA]), 2);
  assert.notEqual(store.news.wake(), null);
  assert.deepEqual(await store.news.run(), { told: 1, owed: 0 });
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), [["wOne", [ID(1), ID(2)]]]);
  // A write that changes nobody's rows looks, and sends nothing.
  store.access.writeRecord(row(2, [ANA], { base: "private" }), 3);
  assert.deepEqual(await store.news.run(), { told: 0, owed: 0 });
  // Both taken back: a row with no setting is deleted, never rewritten.
  store.access.writeRecord(row(1, []), 4);
  store.access.writeRecord(row(2, [], { base: "private" }), 5);
  assert.deepEqual(await store.news.run(), { told: 1, owed: 0 });
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), []);
});

test("one person who cannot be told is owed alone, and later told how it stands then", { skip }, async () => {
  const { env } = world();
  const { store, clock } = workspace(env);
  store.access.put(setOf(1, [row(1, [ANA, MAILED])]));
  const names = [];
  env.down = (name) => (names.push(name), names.length === 1);
  assert.deepEqual(await store.news.run(), { told: 1, owed: 1 });
  assert.equal(store.news.wake() > clock.now, true, "tried again later, not at once");
  assert.deepEqual(await store.news.run(), { told: 0, owed: 1 });
  env.down = () => false;
  store.access.writeRecord(row(1, [MAILED]), 2);
  store.access.writeRecord(row(4, [ANA]), 3);
  await store.news.run();
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), [["wOne", [ID(4)]]]);
  assert.deepEqual(await told(env, { kind: "email", id: "bo@example.test" }), [["wOne", [ID(1)]]]);
  assert.equal(store.news.wake(), null);
});

test("a change made while a send is on its way stays owed", { skip }, async () => {
  const { env } = world();
  const { store, clock } = workspace(env);
  store.access.put(setOf(1, [row(1, [ANA])]));
  let once = false;
  const wrapped = grantInboxes(env);
  const news = grantNews(store.sql, {
    inboxes: { ...wrapped, put: async (...args) => {
      const answer = await wrapped.put(...args);
      if (!once) {
        once = true;
        store.access.writeRecord(row(1, []), 2);
        clock.now += 1;
        await store.news.run();
      }
      return answer;
    } },
    workspaceId: () => "wOne",
    now: () => clock.now,
  });
  // The second look sends nothing: it is cut off before it can.
  env.down = () => once;
  await news.run();
  env.down = () => false;
  assert.notEqual(news.wake(), null, "the taking back is still owed");
  clock.now += 24 * 60 * 60_000;
  await news.run();
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), []);
});

test("an entry that comes late never brings a grant back, and each workspace has its own", { skip }, async () => {
  const { env } = world();
  const inboxes = grantInboxes(env);
  const ana = { kind: "user", id: "uAna" };
  const grants = [{ token: ID(1), kind: "file" }];
  assert.deepEqual(await inboxes.put(ana, { workspaceId: "wOne", seq: 5, grants }), { kept: true });
  assert.deepEqual(await inboxes.put(ana, { workspaceId: "wTwo", seq: 1, grants }), { kept: true });
  assert.deepEqual(await inboxes.put(ana, { workspaceId: "wOne", seq: 7, grants: [] }), { kept: true });
  assert.deepEqual(await inboxes.put(ana, { workspaceId: "wOne", seq: 6, grants }), { kept: false });
  assert.deepEqual(await told(env, ana), [["wTwo", [ID(1)]]]);
  await assert.rejects(inboxes.put(ana, { workspaceId: "wOne", seq: 9, grants: [{ token: "plans/1.md", kind: "file" }] }), "a path is not a token");
});

test("a new secret names new inboxes, and everyone is told again there", { skip }, async () => {
  const { env } = world();
  const { store, clock } = workspace(env);
  store.access.put(setOf(1, [row(1, [ANA])]));
  await store.news.run();
  env.GATEWAY_SECRET = "another-made-up-secret";
  const after = grantNews(store.sql, { inboxes: grantInboxes(env), workspaceId: () => "wOne", now: () => clock.now });
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), []);
  let armed = 0;
  let work = null;
  after.started(() => (armed += 1), (promise) => (work = promise));
  await work;
  assert.equal(armed, 1);
  assert.deepEqual(await after.run(), { told: 1, owed: 0 });
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), [["wOne", [ID(1)]]]);
});

test("the control plane's door reaches no inbox, and a person's object answers only for its person", { skip }, async () => {
  const { env } = world();
  for (const op of ["grant.inbox.list", "grant.inbox.put"]) {
    const answer = await handleWorkspaceStoreDoor(
      new Request("https://gateway/internal/workspace-store", { method: "POST", headers: { authorization: `Bearer ${env.GATEWAY_SECRET}`, "x-workspace-ticket": "t", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: "{}" }),
      env,
      { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "wOne", owners: [] }) } },
    );
    assert.equal(answer.status, 403);
  }
  const { store } = workspace(env);
  store.access.put(setOf(1, [row(1, [ANA]), row(2, [MAILED])]));
  await store.news.run();
  const sql = durableSql();
  const personal = { sql, objects: texObjects(sql), rows: workspaceRows(sql), person: personRows(sql), members: workspaceMembers(sql), inboxes: grantInboxes(env) };
  personal.person.pin("uAna");
  const find = async (fields) => {
    const response = await serveWorkspaceStore(personal, new Request("https://ws/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "person.shared.find" })) }, body: JSON.stringify({ personalWorkspaceId: "pAna", ...fields }) }));
    return { status: response.status, body: await response.json() };
  };
  const found = await find({ userId: "uAna", emails: ["bo@example.test"] });
  assert.deepEqual(found.body.workspaces.map((entry) => entry.grants[0].token).sort(), [ID(1), ID(2)]);
  assert.equal((await find({ userId: "uSomebody", emails: [] })).status, 422);
});

/* --------------------------------- the list -------------------------------- */

const ROWS = [
  { id: "f1", noteId: ID(1), path: "clients", kind: "folder" },
  { id: "n2", noteId: ID(2), path: "clients/acme.md", kind: "file" },
  { id: "n3", noteId: ID(3), path: "plans/q1.md", kind: "file" },
  { id: "o_folder", path: "made-here", kind: "folder" },
];

function listed(records, more = {}) {
  const { env } = world();
  const { store } = workspace(env);
  store.rows.put(ROWS.map((entry) => ({ ...entry, at: 10 })));
  store.members.put("members", [{ userId: "uMember", personalWorkspaceId: "pMember", role: "editor", groups: [], at: 10 }]);
  store.access.put(setOf(1, records));
  store.rows.putRules(more.guest ?? store.access.render("guest"), "guest");
  const asked = [{ token: ID(1), kind: "folder" }, { token: ID(2), kind: "file" }, { token: ID(3), kind: "file" }, { token: "o_folder", kind: "folder" }, { token: ID(9), kind: "file" }];
  return { store, list: async (fields = {}) => await grantListAnswer(store, { userId: "uAna", emails: [], rows: asked, ...fields }, 1_000_000) };
}

const folder = (n, path, grantees) => ({ token: typeof n === "string" ? n : ID(n), kind: "folder", path, base: null, grantees });

test("the list names each row that names the reader, with who shared it and when", { skip }, async () => {
  const { store, list } = listed([folder(1, "clients", [ANA]), row(3, [{ ...MAILED, grantedAt: 50 }, { ...ANA, grantedBy: "uOther", grantedAt: 300 }], { path: "plans/q1.md" }), folder("o_folder", "made-here", [ANA])]);
  const answer = await list({ emails: ["Bo@example.test"] });
  assert.deepEqual(answer.items, [
    { token: ID(1), kind: "folder", path: "clients", noteId: ID(1), sharedBy: "uOwner", sharedAt: 100 },
    { token: ID(3), kind: "file", path: "plans/q1.md", noteId: ID(3), sharedBy: "uOther", sharedAt: 300 },
    { token: "o_folder", kind: "folder", path: "made-here", noteId: null, sharedBy: "uOwner", sharedAt: 100 },
  ]);
  // `clients/acme.md` opens through its folder, and is the folder's to show: it is not in the list above.
  // And what the list names, the granted read opens by the same name, a folder with no note id too.
  assert.equal((await grantViewAnswer(store, { userId: "uAna", emails: [], noteId: "o_folder" })).view.path, "made-here");
});

test("a row taken back, held back, a blocked person's or a member's is not listed", { skip }, async () => {
  const q1 = (grantees) => [row(3, grantees, { path: "plans/q1.md" })];
  assert.equal((await listed(q1([ANA])).list()).items.length, 1);
  assert.deepEqual((await listed(q1([MAILED])).list()).items, []);
  assert.deepEqual((await listed(q1([ANA]), { guest: { folders: [], notes: [{ path: "plans/q1.md", visibility: "private" }], accessVersion: 1 } }).list()).items, []);
  assert.deepEqual((await listed(q1([ANA])).list({ blocked: ["uOwner"] })).items, []);
  assert.deepEqual((await listed(q1([{ ...ANA, id: "uMember" }])).list({ userId: "uMember" })).items, []);
  const { store, list } = listed(q1([ANA]));
  store.rows.setHome("bucket");
  assert.deepEqual(await list(), { served: false });
});

test("a grant given again after the clock stepped back is still told", { skip }, async () => {
  const { env } = world();
  const { store, clock } = workspace(env);
  store.access.put(setOf(1, [row(1, [ANA])]));
  await store.news.run();
  clock.now += 10;
  store.access.writeRecord(row(1, []), 2);
  await store.news.run();
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), []);
  clock.now -= 5;
  store.access.writeRecord(row(1, [ANA]), 3);
  await store.news.run();
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), [["wOne", [ID(1)]]]);
});

// Sabotage, each confirmed to fail here: `grantnews` out of `workspaceStore.js`'s due list, or its `runIfDue` line gone.
test("the real object tells people from its own alarm, and is then at rest", { skip }, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const { WorkspaceStore } = await import("../src/workspaceStore.js");
  const { durableSqlite } = await import("./durableSqlite.mjs");
  const { env } = world();
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-id-news" },
    storage: { sql, transactionSync: transact, getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, env);
  const store = object.ready();
  store.rows.pinWorkspace("wOne");
  store.access.put(setOf(1, [row(1, [ANA])]));
  object.armFor("grantnews");
  await object.alarm();
  assert.deepEqual(await told(env, { kind: "user", id: "uAna" }), [["wOne", [ID(1)]]]);
  assert.equal(store.grantNews.wake(), null, "nobody is owed, so nothing wakes it again");
});
