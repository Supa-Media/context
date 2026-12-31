// A member's row names, read against the rows the object holds (`src/workspaceStore/rowNames.js`): `names` through
// `serve.js` `judgeFor`, and `rules` as `ws.open` answers them. Every id is made up.
import { test } from "node:test";
import assert from "node:assert/strict";

import { canSee } from "../src/privacy/engine.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { texObjects } from "../src/texStore/objects.js";
import { keepRules, writeAccess } from "../src/workspaceStore/accessWrite.js";
import { serveBindingCall } from "../src/workspaceStore/bindingRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { parsedRules } from "../src/workspaceStore/parsedRules.js";
import { memberRowGrants } from "../src/workspaceStore/rowNames.js";
import { grantFacts } from "../src/workspaceStore/grantFacts.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { judgeFor, serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { TREE_READER_HEADER, treeSockets } from "../src/workspaceStore/treeSockets.js";
import { durableSqlite } from "./durableSqlite.mjs";

const PLAN = "0190aaaa-0000-7000-8000-00000000000a";
const FOLDER = "0190aaaa-0000-7000-8000-0000000000f0";
const HOME = "0190aaaa-0000-7000-8000-0000000000c0";
const HOME_PATH = "tex/groups/one-two-three";
const user = (id, role = "view") => ({ kind: "user", id, role });
const names = (...ids) => ids.map((id) => `@#${id}`);

function object({ equal = true, plan = [], folder = [], home = [], extra = [] } = {}) {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  const members = workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows) });
  rows.setHome("object");
  rows.put([
    { id: "row-plan", noteId: PLAN, path: "notes/plan.md", kind: "file", at: 1 },
    { id: "row-folder", noteId: FOLDER, path: "shared", kind: "folder", at: 1 },
    { id: "row-in", noteId: "0190aaaa-0000-7000-8000-00000000000b", path: "shared/in.md", kind: "file", at: 1 },
    { id: "row-home", noteId: HOME, path: HOME_PATH, kind: "folder", at: 1 },
    { id: "row-chat", noteId: "0190aaaa-0000-7000-8000-00000000000c", path: `${HOME_PATH}/a.md`, kind: "file", at: 1 },
    ...extra.map((id, index) => ({ id: `row-x${index}`, noteId: id, path: `many/${index}.md`, kind: "file", at: 1 })),
  ]);
  access.put({
    version: 5,
    rows: [
      { token: PLAN, kind: "file", path: "notes/plan.md", base: "private", grantees: plan },
      { token: FOLDER, kind: "folder", path: "shared", base: "private", grantees: folder },
      ...(home.length > 0 ? [{ token: HOME, kind: "folder", path: HOME_PATH, base: null, grantees: home }] : []),
      ...extra.map((id, index) => ({ token: id, kind: "file", path: `many/${index}.md`, base: "private", grantees: [user("ben")] })),
    ],
    pending: [], accounts: false, sealsChats: false, moving: 0,
  });
  access.recordParity({ version: 5, audiences: { member: { equal }, guest: { equal } } }, 1);
  keepRules({ rows, access, now: 5 }, 5);
  members.put("members", [
    { userId: "olu", personalWorkspaceId: "pOlu", role: "owner", groups: [], at: 1 },
    { userId: "ada", personalWorkspaceId: "pAda", role: "member", groups: [], at: 1 },
    { userId: "ben", personalWorkspaceId: "pBen", role: "editor", groups: ["crew"], at: 1 },
  ]);
  members.setHome("object");
  const store = { sql, rows, access, members };
  let now = 10;
  return {
    store,
    set: (grantees, path = "notes/plan.md") => assert.equal(writeAccess({ rows, access, now: (now += 1) }, { path, grantees, actor: { role: "owner", userId: "olu" } }).answer.ok, true),
    /** Whether the object answers `path` to `userId` bringing `groups`. */
    here: (userId, groups, path = "notes/plan.md", scope = "team") => judgeFor(rows, { scope, groups, userId }, members).sees(rows.byPath(path)),
    /** Whether the gateway would, by the rules `ws.open` hands it and the session's own `groups`. */
    gateway: async (userId, groups, path = "notes/plan.md", scope = "team") => {
      const { rules: held } = await serveBindingCall(store, "ws.open", { userId }, "object").json();
      const { rules, overrides } = parsedRules(held);
      return canSee(path, scope, rules, overrides, new Set(groups));
    },
  };
}

/** Both places a read is judged answer `expected`. */
async function reads(at, userId, groups, expected, path, scope) {
  assert.equal(at.here(userId, groups, path, scope), expected, `${userId} here`);
  assert.equal(await at.gateway(userId, groups, path, scope), expected, `${userId} at the gateway`);
}

test("a row name is read against the row's list", async () => {
  const at = object({ plan: [user("ada"), user("ben")] });
  await reads(at, "ada", names(PLAN), true);
  await reads(at, "ben", names(PLAN), true);
  at.set([user("ben")]);
  await reads(at, "ada", names(PLAN), false);
  await reads(at, "ben", names(PLAN), true);
  at.set([user("ada"), user("ben")]);
  await reads(at, "ada", names(PLAN), true);
});

test("a list of every member, and a list of one person", async () => {
  const at = object({ plan: [{ kind: "members", id: "members", role: "view" }, user("ben")] });
  await reads(at, "ada", names(PLAN), true);
  at.set([user("ben")]);
  await reads(at, "ada", names(PLAN), false);
  await reads(at, "ben", names(PLAN), true);
});

test("a folder's list covers what is in it", async () => {
  const at = object({ folder: [user("ada"), user("ben")] });
  await reads(at, "ada", names(FOLDER), true, "shared/in.md");
  at.set([user("ben")], "shared");
  await reads(at, "ada", names(FOLDER), false, "shared/in.md");
  await reads(at, "ben", names(FOLDER), true, "shared/in.md");
});

test("group and address grants are resolved by the control plane", async () => {
  const at = object({ plan: [{ kind: "group", id: "g1", role: "view" }] });
  await reads(at, "ben", names(PLAN), true);
  await reads(at, "ben", [], false);
  await reads(at, "ada", names(PLAN), false);
  at.set([{ kind: "email", id: "ada@example.com", role: "view" }]);
  await reads(at, "ada", names(PLAN), true);
  await reads(at, "ada", [], false);
});

test("nothing is added: a reader who brings no name gets none", async () => {
  const at = object({ plan: [user("ada")] });
  await reads(at, "ada", [], false);
});

test("the edit name goes with the role", () => {
  const { store, set } = object({ plan: [user("ada", "edit"), user("ben")] });
  const both = new Set([`@#${PLAN}`, `@#${PLAN}!edit`, "@crew"]);
  const held = (id) => [...store.members.rowGrants.names(store.members.member(id), both)];
  assert.deepEqual(held("ada"), [...both]);
  assert.deepEqual(held("ben"), [`@#${PLAN}`, "@crew"]);
  set([user("ada"), user("ben")]);
  assert.deepEqual(held("ada"), [`@#${PLAN}`, "@crew"]);
});

test("an owner reads as before, a room's names included; a chat home is read by its own people", async () => {
  const at = object({ plan: [user("ada")], home: [user("ada")] });
  await reads(at, "olu", [], true, undefined, "private");
  await reads(at, "olu", names(PLAN), true);
  await reads(at, "ada", names(HOME), true, `${HOME_PATH}/a.md`);
  await reads(at, "olu", names(HOME), false, `${HOME_PATH}/a.md`, "private");
  await reads(at, "ben", names(HOME), false, `${HOME_PATH}/a.md`);
});

test("names are kept as brought where the rules were not rendered from the set held", async () => {
  const at = object({ equal: false, plan: [user("ben")] });
  await reads(at, "ada", names(PLAN), true);
});

test("a reader with more names than one statement takes is answered for each of them", async () => {
  const many = Array.from({ length: 200 }, (_, index) => `0190aaaa-0000-7000-8000-1000000${String(index).padStart(5, "0")}`);
  const at = object({ extra: many });
  for (const index of [0, 95, 199]) {
    await reads(at, "ada", names(...many), false, `many/${index}.md`);
    await reads(at, "ben", names(...many), true, `many/${index}.md`);
  }
});

test("each member is answered the rules as they apply to them", () => {
  const { store } = object({ plan: [user("ada")] });
  const held = store.rows.rules("member");
  const rulesFor = (id) => store.members.rowGrants.rules(store.members.member(id), held);
  assert.equal(rulesFor("ada"), held);
  assert.equal(rulesFor("olu"), held);
  assert.notEqual(rulesFor("ben").etag, held.etag);
  assert.deepEqual(rulesFor("ben").notes, held.notes.map((note) => (note.path === "notes/plan.md" ? { ...note, visibility: "private" } : note)));
  assert.equal(rulesFor("ada"), held);
});

test("a file list already open follows the list of people on a note", async () => {
  const { store } = object({ plan: [user("ada"), user("ben")] });
  Object.assign(store, { transact: (run) => run(), mirror: mirrorOutbox(store.sql), mirrorSoon: async () => {}, flushMirror: async () => ({ done: true }) });
  const accepted = [];
  const socket = () => ({
    sent: [], readyState: 1, attachment: null,
    send(frame) { this.sent.push(JSON.parse(frame)); },
    close() { this.readyState = 3; },
    serializeAttachment(value) { this.attachment = structuredClone(value); },
    deserializeAttachment() { return this.attachment; },
  });
  const state = { acceptWebSocket: (ws) => accepted.push(ws), getWebSockets: () => accepted.filter((ws) => ws.readyState === 1) };
  const tree = treeSockets(state, store.sql, store, { now: () => 1000, pair: () => [socket(), socket()], schedule: () => {}, upgraded: () => ({ status: 101 }) });
  store.onTreeChange = (change) => tree.changed(change);
  const open = async (userId) => {
    const reader = { scope: "team", groups: names(PLAN), deadline: 200_000, userId };
    tree.accept(new Request("https://x/tree", { headers: { [TREE_READER_HEADER]: JSON.stringify(reader) } }));
    const ws = accepted.at(-1);
    await tree.message(ws, JSON.stringify({ t: "watch", folders: ["notes"] }));
    return () => ws.sent.at(-1).page.entries.map((entry) => entry.path);
  };
  const ada = await open("ada");
  const ben = await open("ben");
  assert.deepEqual([ada(), ben()], [["notes/plan.md"], ["notes/plan.md"]]);
  const written = await serveWrites(store, "ws.write.access", { workspaceId: "w1", path: "notes/plan.md", grantees: [user("ben")], actor: { role: "owner", userId: "olu" } }, 20);
  assert.equal(written.status, 200);
  await tree.flush();
  assert.deepEqual([ada(), ben()], [[], ["notes/plan.md"]]);
});

test("an emptied list with one person added is read by that person, by path and by note id", async () => {
  for (const visibility of ["list", "private"]) {
    const at = object({ plan: [user("ada"), { kind: "members", id: "members", role: "view" }] });
    Object.assign(at.store, { transact: (run) => run(), mirror: mirrorOutbox(at.store.sql), mirrorSoon: async () => {}, flushMirror: async () => ({ done: true }) });
    const owner = { role: "owner", userId: "olu" };
    const call = async (op, fields) => {
      const answer = await serveWrites(at.store, op, { workspaceId: "w1", path: "notes/plan.md", actor: owner, ...fields }, 20);
      assert.equal((await answer.json()).ok, true, op);
    };
    const byId = async (userId) => {
      const body = { workspaceId: "w1", noteIds: [PLAN], scope: "team", groups: names(PLAN), audience: "member", userId };
      const answer = await serveWorkspaceStore(at.store, new Request("https://x/", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.rows.resolve" })) }, body: JSON.stringify(body) }));
      assert.equal(answer.status, 200);
      return JSON.stringify(await answer.json()).includes("notes/plan.md");
    };
    await reads(at, "ada", names(PLAN), true);
    assert.equal(await byId("ada"), true);
    if (visibility === "private") await call("ws.write.noteVisibility", { visibility: "private" });
    await call("ws.write.access", { grantees: [] });
    await reads(at, "ada", names(PLAN), false);
    await call("ws.write.access", { grantees: [user("ben")], mode: "add" });
    await reads(at, "ada", names(PLAN), false);
    await reads(at, "ben", names(PLAN), true);
    assert.deepEqual([await byId("ada"), await byId("ben")], [false, true]);
  }
});

test("the rules are read by a list of their own version", async () => {
  const LATER = 40;
  const both = [user("ada"), user("ben")];
  const setAt = (version, grantees) => ({
    version, rows: [{ token: PLAN, kind: "file", path: "notes/plan.md", base: "private", grantees }], pending: [], accounts: false, sealsChats: false, moving: 0,
  });
  const refused = { ...setAt(LATER, both), rows: "none" };
  for (const written of [false, true]) {
    for (const extra of [{}, { access: refused }]) {
      const at = object({ plan: [user("ben")] });
      Object.assign(at.store, { transact: (run) => run(), mirror: mirrorOutbox(at.store.sql), mirrorSoon: async () => {}, flushMirror: async () => ({ done: true }) });
      if (written) {
        at.set([user("ben", "edit")]);
        at.set([user("ben")]);
      }
      await reads(at, "ada", names(PLAN), false);
      const held = at.store.rows.rules("member");
      const rules = { member: { ...held, accessVersion: LATER, etag: "rows:0.40" }, guest: { ...at.store.rows.rules("guest"), accessVersion: LATER, etag: "rows:0.40" } };
      const answer = await serveWorkspaceStore(at.store, new Request("https://x/", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
        body: JSON.stringify({ workspaceId: "w1", rows: [], removed: [], at: 50, rules, ...extra }),
      }));
      assert.equal(answer.status, 200);
      assert.equal(at.store.rows.rules("member").accessVersion, LATER);
      assert.notEqual(at.store.access.version(), LATER);
      await reads(at, "ada", names(PLAN), true);
      await reads(at, "ben", names(PLAN), true);
    }
  }
});

test("each answer is read from the list held at the time", async () => {
  const at = object({ plan: [user("ben")] });
  await reads(at, "ada", names(PLAN), false);
  await reads(at, "ben", names(PLAN), true);
  const { access } = at.store;
  assert.equal(access.put({ ...access.set(), rows: access.set().rows.map((row) => (row.token === PLAN ? { ...row, grantees: [user("ada")] } : row)) }).kept, true);
  access.recordParity({ version: 5, audiences: { member: { equal: true }, guest: { equal: true } } }, 2);
  await reads(at, "ada", names(PLAN), true);
  await reads(at, "ben", names(PLAN), false);
});

test("reads answered as brought are counted, a line a minute, by number alone", () => {
  const lines = [];
  let now = 0;
  const grants = (equal) => {
    const { store } = object({ equal, plan: [user("ben")] });
    return { store, reads: memberRowGrants(store.sql, store.access, store.rows, null, { now: () => now, log: (line) => lines.push(line) }) };
  };
  const settled = grants(true);
  settled.reads.names(settled.store.members.member("ada"), new Set(names(PLAN)));
  assert.deepEqual(lines, []);

  const { store, reads: aside } = grants(false);
  const ada = store.members.member("ada");
  aside.names(ada, new Set(["crew"]));
  assert.deepEqual(lines, [], "no row name was brought");
  aside.names(ada, new Set(names(PLAN)));
  aside.names(ada, new Set(names(PLAN)));
  aside.rules(ada, store.rows.rules("member"));
  now = 60_000;
  aside.names(ada, new Set(names(PLAN)));
  assert.deepEqual(lines, [{ event: "row_names_as_brought", count: 1 }, { event: "row_names_as_brought", count: 3 }]);
});

// --- A member's edit grant, judged by the workspace object itself (`rowNames.js` `editVerdict`, `ws.access.edit`):
// the object-side door the gateway's save route asks. Covers a note and a folder grant, a note row overriding its
// folder, a closed private subfolder, a revoked grant, group and address grants (an unknown fact failing closed),
// an unsettled rule set, no access set, open marks and an object's door refusing another workspace. Fake ids only.
{
const ID = (n) => `0199c000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WORLD = "w1";
const OWNER = "uOwner1";
const MEMBER = "uMember1";
const EDITOR = "uEditor1";
const NOTE = ID(2);
const FOLDER = ID(1);
const OWN = ID(3);
const CLOSED = ID(4);
const INSIDE = ID(5);
const OTHER = ID(6);

const ROWS = [
  { id: "f1", noteId: FOLDER, path: "clients", kind: "folder" },
  { id: "n2", noteId: NOTE, path: "clients/note.md", kind: "file" },
  { id: "n3", noteId: OWN, path: "clients/own.md", kind: "file" },
  { id: "f4", noteId: CLOSED, path: "clients/closed", kind: "folder" },
  { id: "n5", noteId: INSIDE, path: "clients/closed/x.md", kind: "file" },
  { id: "n6", noteId: OTHER, path: "plans/other.md", kind: "file" },
];

const edit = (id) => ({ kind: "user", id, role: "edit" });
const view = (id) => ({ kind: "user", id, role: "view" });

const SET = (version = 5, replacement = null) => {
  const base = [
    { token: FOLDER, kind: "folder", path: "clients", base: null, grantees: [edit(MEMBER)] },
    { token: OWN, kind: "file", path: "clients/own.md", base: null, grantees: [view(MEMBER)] },
    { token: CLOSED, kind: "folder", path: "clients/closed", base: "private", grantees: [] },
    { token: OTHER, kind: "file", path: "plans/other.md", base: null, grantees: [view(MEMBER)] },
  ];
  const rows = replacement === null ? base : [...base.filter((row) => row.token !== replacement.token && row.path !== replacement.path), replacement];
  return { version, rows, pending: [], accounts: false, sealsChats: false, moving: 0 };
};

function fixture({ set = SET(), home = "object", accessHome = "object", facts = [], parity = true } = {}) {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  const grantFactsRows = grantFacts(sql);
  const members = workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows, grantFactsRows, { log: () => {} }) });
  const store = { sql, objects: texObjects(sql), rows, access, grantFacts: grantFactsRows, members };
  rows.setHome(home);
  rows.pinWorkspace(WORLD);
  rows.put(ROWS.map((row) => ({ ...row, at: 10 })));
  members.put("members", [
    { userId: OWNER, personalWorkspaceId: "pOwner1", role: "owner", groups: [], at: 10 },
    { userId: EDITOR, personalWorkspaceId: "pEditor1", role: "editor", groups: [], at: 10 },
    { userId: MEMBER, personalWorkspaceId: "pMember1", role: "member", groups: ["crew"], at: 10 },
  ]);
  members.setHome(accessHome);
  if (facts.length > 0) grantFactsRows.put(facts, 1);
  if (set !== null) {
    access.put(set);
    if (parity) access.recordParity({ version: set.version, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
    keepRules({ rows, access, now: 5 }, set.version);
  }
  const call = async (op, fields = {}, workspaceId = WORLD) => {
    const response = await serveWorkspaceStore(
      store,
      new Request("https://ws/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId }) }),
    );
    return { status: response.status, body: await response.json() };
  };
  return { store, rows, access, members, call };
}

test("a member's edit grant on a note or its folder allows it, a view grant does not, and the nearest row decides", () => {
  const { members } = fixture();
  const grants = members.rowGrants;
  const member = members.member(MEMBER);
  assert.equal(grants.mayEdit(member, "clients/note.md"), true, "the folder's edit grant governs a note under it");
  assert.equal(grants.mayEdit(member, "clients/own.md"), false, "the note's own view list replaces its folder's edit grant");
  assert.equal(grants.mayEdit(member, "clients/closed/x.md"), false, "a private subfolder with no grant is closed");
  assert.equal(grants.mayEdit(member, "plans/other.md"), false, "a view grant is not edit");
  assert.equal(grants.mayEdit(members.member(OWNER), "clients/note.md"), false, "the door is the member's alone");
  assert.equal(grants.mayEdit(members.member(EDITOR), "clients/note.md"), false, "an editor writes through the scope, not this door");
});

test("removing the edit grant ends the door at once", () => {
  const at = fixture();
  const member = at.members.member(MEMBER);
  assert.equal(at.members.rowGrants.mayEdit(member, "clients/note.md"), true);
  const answer = writeAccess(
    { rows: at.rows, access: at.access, now: 20 },
    { path: "clients", grantees: [view(MEMBER)], actor: { role: "owner", userId: OWNER } },
  );
  assert.equal(answer.answer.ok, true);
  keepRules({ rows: at.rows, access: at.access, now: 20 }, at.access.version());
  assert.equal(at.members.rowGrants.mayEdit(member, "clients/note.md"), false);
});

test("group and address edit grants match only through a known fact; an unknown fact fails closed", () => {
  const groupRow = (id) => ({ token: OTHER, kind: "file", path: "plans/other.md", base: null, grantees: [{ kind: "group", id, role: "edit" }] });
  const onlyGroup = fixture({ set: SET(5, groupRow("g1")), facts: [{ kind: "group", id: "g1", value: "crew" }] });
  assert.equal(onlyGroup.members.rowGrants.mayEdit(onlyGroup.members.member(MEMBER), "plans/other.md"), true, "the member is in the group");
  assert.equal(onlyGroup.members.rowGrants.mayEdit(onlyGroup.members.member(EDITOR), "plans/other.md"), false, "an editor is not in the group");
  const noFact = fixture({ set: SET(5, groupRow("g1")) });
  assert.equal(noFact.members.rowGrants.mayEdit(noFact.members.member(MEMBER), "plans/other.md"), false, "an unresolved group fact never grants edit");
  const email = fixture({
    set: SET(5, { token: OTHER, kind: "file", path: "plans/other.md", base: null, grantees: [{ kind: "email", id: "pat@example.test", role: "edit" }] }),
    facts: [{ kind: "email", id: "pat@example.test", value: MEMBER }],
  });
  assert.equal(email.members.rowGrants.mayEdit(email.members.member(MEMBER), "plans/other.md"), true);
  assert.equal(email.members.rowGrants.mayEdit(email.members.member(EDITOR), "plans/other.md"), false);
});

test("no access set or an unsettled rule set answers no, and the door says it cannot tell yet", async () => {
  const none = fixture({ set: null });
  assert.equal(none.members.rowGrants.mayEdit(none.members.member(MEMBER), "clients/note.md"), false);
  assert.deepEqual(await none.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" }), { status: 200, body: { edit: false, unavailable: true } });
  const unsettled = fixture({ parity: false });
  assert.equal(unsettled.members.rowGrants.mayEdit(unsettled.members.member(MEMBER), "clients/note.md"), false);
  assert.deepEqual(await unsettled.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" }), { status: 200, body: { edit: false, unavailable: true } });
  assert.deepEqual(unsettled.members.rowGrants.editVerdict(unsettled.members.member(MEMBER), "clients/note.md"), { edit: false, unavailable: true });
});

test("ws.access.edit answers through the object's door, refuses non-object homes, and refuses another workspace", async () => {
  const at = fixture();
  assert.deepEqual((await at.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" })), { status: 200, body: { edit: true } });
  assert.deepEqual((await at.call("ws.access.edit", { userId: MEMBER, path: "clients/own.md" })), { status: 200, body: { edit: false } });
  assert.deepEqual((await at.call("ws.access.edit", { userId: "uNobody", path: "clients/note.md" })), { status: 200, body: { edit: false } });
  assert.deepEqual((await at.call("ws.access.edit", { userId: MEMBER })), { status: 200, body: { edit: false } });
  const bucket = fixture({ home: "bucket" });
  assert.deepEqual(await bucket.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" }), { status: 200, body: { edit: false } });
  const convexHome = fixture({ accessHome: "convex" });
  assert.deepEqual(await convexHome.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" }), { status: 200, body: { edit: false } });
  const other = await at.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" }, "w2");
  assert.notEqual(other.status, 200);
  assert.equal(other.body.edit, undefined);
});

test("a removed (tombstoned) member answers no at once", async () => {
  const at = fixture();
  assert.equal(at.members.rowGrants.mayEdit(at.members.member(MEMBER), "clients/note.md"), true);
  assert.deepEqual(at.members.remove("members", [MEMBER], 20), [MEMBER]);
  assert.equal(at.members.rowGrants.mayEdit(at.members.member(MEMBER), "clients/note.md"), false);
  assert.deepEqual(await at.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" }), { status: 200, body: { edit: false } });
});

test("an outer folder's edit grant never opens the sealed chat homes", async () => {
  const texFolder = { token: ID(9), kind: "folder", path: "tex", base: null, grantees: [edit(MEMBER)] };
  const at = fixture({ set: SET(5, texFolder) });
  assert.equal(at.members.rowGrants.mayEdit(at.members.member(MEMBER), "tex/plan.md"), true);
  assert.equal(at.members.rowGrants.mayEdit(at.members.member(MEMBER), "tex/groups/chat/note.md"), false);
  assert.deepEqual(await at.call("ws.access.edit", { userId: MEMBER, path: "tex/groups/chat/note.md" }), { status: 200, body: { edit: false } });
});

test("ws.access.edit waits for an open narrowing mark before judging the grant", async () => {
  const at = fixture();
  let checks = 0;
  at.store.marks = { behind: () => (checks += 1) < 3 };
  assert.deepEqual(await at.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" }), { status: 200, body: { edit: true } });
  assert.ok(checks >= 3, `the op did not wait on the mark: ${checks}`);
  // Still open after the wait: the object cannot tell yet, never a terminal refusal.
  at.store.marks = { behind: () => true };
  assert.deepEqual(await at.call("ws.access.edit", { userId: MEMBER, path: "clients/note.md" }), { status: 200, body: { edit: false, unavailable: true } });
});
}
