// The names a workspace's rows give the person reading, laid on their session as the store opens
// (src/store/heldNames.js, src/workspaceStore/rowNames.js `held`, `ws.open`). The rows live only in the workspace's
// object, so without this a member named on a private note is told it is shared and still can't open it. Proves: a
// member named by account, `members`, a group or a folder opens it with a session that brought no name, for view and for
// edit, and no longer once taken off; a folder the object made (`o_…`) too; what isn't known gives nothing; and a
// session that doesn't read as its person is given none. A group is known by its id alone, so a deleted group's note stays
// shut to a new group of its name; and nothing is given that the rules themselves leave out.
//
// Sabotage, each confirmed to fail here: a group matched by name; `sealed` or `accounts` ignored in `held`; every address counted as the member's; `held` without `decides`; a
// token pattern without `_`; `readsAsPerson` without its room, chat, seat run or client check; `takeHeldNames` not
// called by `openedFromObject`; a room given its asker's names alone, or its people's union; an owner in it given none of
// the others'; a room's brought row names kept; its members or its asker's role not checked; a guest's chat's `readers` not asked about, or their role not read; `asPerson` dropped by `judgedReader`.
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { keepRules } from "../src/workspaceStore/accessWrite.js";
import { judgedReader, workspaceMembers } from "../src/workspaceStore/members.js";
import { memberRowGrants } from "../src/workspaceStore/rowNames.js";
import { grantFacts } from "../src/workspaceStore/grantFacts.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { workspaceHandles } from "../src/workspaceStore/handleCache.js";
import { serveBindingCall } from "../src/workspaceStore/bindingRows.js";
import { serveMembersCall } from "../src/workspaceStore/serveMembers.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { TREE_READER_HEADER, treeSockets } from "../src/workspaceStore/treeSockets.js";
import { openedFromObject } from "../src/store/objectBinding.js";
import { readsAsPerson, shareHeldNames } from "../src/store/heldNames.js";
import { attachContextOpener, onceEach, prefetchNamedContexts } from "../src/http/contextOpener.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { sessionFromPayload } from "../src/session.js";
import { normalizeSession } from "../src/sessionPayload.js";
import { canSee, READS_AS_CHAT, READS_AS_GUEST } from "../src/privacy/engine.js";
import { parsedRules } from "../src/workspaceStore/parsedRules.js";
import { durableSqlite } from "./durableSqlite.mjs";

// Fake identifiers only.
const PLAN = "0190aaaa-0000-7000-8000-00000000000a";
const MADE = "o_0123456789abcdef0123456789abcdef";
const OWNER = { role: "owner", userId: "olu", clientId: "context_console" };

function object({ equal = true, plan = [], at = "notes/plan.md", accounts = false } = {}) {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  const facts = grantFacts(sql);
  const members = workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows, facts, { log: () => {} }) });
  const store = { sql, rows, access, members, grantFacts: facts, handles: workspaceHandles(sql), mirror: mirrorOutbox(sql), mirrorSoon() {}, transact };
  rows.pinWorkspace("ws_one");
  rows.setHome("object");
  rows.put([
    { id: "row-notes", path: "notes", kind: "folder", at: 1 },
    { id: "row-plan", noteId: PLAN, path: at, kind: "file", at: 1 },
    { id: MADE, path: "made", kind: "folder", at: 1 },
    { id: "row-in", noteId: "0190aaaa-0000-7000-8000-00000000000b", path: "made/in.md", kind: "file", at: 1 },
  ]);
  access.put({ version: 5, rows: [{ token: MADE, kind: "folder", path: "made", base: "private", grantees: [] }, { token: PLAN, kind: "file", path: at, base: "private", grantees: plan }], pending: [], accounts, sealsChats: false, moving: 0 });
  access.recordParity({ version: 5, audiences: { member: { equal }, guest: { equal } } }, 1);
  keepRules({ rows, access, now: 5 }, 5);
  members.put("members", [
    { userId: "olu", personalWorkspaceId: "pOlu", role: "owner", groups: [], at: 1 },
    { userId: "ada", personalWorkspaceId: "pAda", role: "member", groups: [], at: 1 },
    { userId: "ben", personalWorkspaceId: "pBen", role: "editor", groups: ["crew"], groupIds: ["g1"], at: 1 },
  ]);
  members.setHome("object");
  let now = 10;
  const send = async (path, kind, grantees, resolved = []) => {
    const response = await serveWrites(store, "ws.write.sharing", { workspaceId: "ws_one", workspaceKind: "shared", path, kind, base: "private", grantees, resolved, actor: OWNER }, (now += 1));
    return await response.json();
  };
  return { store, send };
}

const session = (userId, more = {}) => ({ workspaceId: "ws_one", workspaceSlug: "one", actorUserId: userId, actorClientId: "context_console", scope: "team", role: "member", room: null, chatNames: null, grantedGroups: new Set(), ...more });

/** What the gateway makes of `path` for a session once its store is opened: view and edit. */
async function opens(store, reading, path, id) {
  const client = { open: async (userId, asked) => ({ ...(await serveBindingCall(store, "ws.open", { userId, ...asked }, "object").json()), encryption: "none" }) };
  const { rules: held } = await openedFromObject(reading, { GATEWAY_SECRET: "a-made-up-gateway-secret" }, {}, { client });
  if (!held) return null;
  const { rules, overrides } = parsedRules(held);
  return { view: canSee(path, reading.scope, rules, overrides, reading.grantedGroups), edit: reading.grantedGroups.has(`@#${id}!edit`) };
}

test("a member named on a private note opens it, to view or to edit, and no longer once taken off", async () => {
  const { store, send } = object();
  assert.deepEqual(await opens(store, session("ada"), "notes/plan.md", PLAN), { view: false, edit: false });
  assert.equal((await send("notes/plan.md", "file", [{ userId: "ada", role: "view" }], [{ handle: "ada", grantee: { kind: "user", id: "ada" } }])).ok, true);
  assert.deepEqual(await opens(store, session("ada"), "notes/plan.md", PLAN), { view: true, edit: false });
  assert.deepEqual(await opens(store, session("ben"), "notes/plan.md", PLAN), { view: false, edit: false }, "nobody else");
  assert.equal((await send("notes/plan.md", "file", [{ userId: "ada", role: "edit" }])).ok, true);
  assert.deepEqual(await opens(store, session("ada"), "notes/plan.md", PLAN), { view: true, edit: true });
  assert.equal((await send("notes/plan.md", "file", [])).ok, true);
  assert.deepEqual(await opens(store, session("ada"), "notes/plan.md", PLAN), { view: false, edit: false });
});

test("a member's own address names the member; anybody else's stays an address and opens nothing here", async () => {
  const { store, send } = object();
  const list = [{ email: "Ada@example.test", role: "view" }, { email: "cy@example.test", role: "view" }];
  assert.deepEqual(await send("notes/plan.md", "file", list), { ok: false, code: "RESOLVE", handles: [], users: ["ada@example.test", "cy@example.test"] });
  await send("notes/plan.md", "file", list, [{ handle: "ada@example.test", grantee: { kind: "user", id: "ada" } }, { handle: "cy@example.test", grantee: null }]);
  assert.deepEqual(store.access.set().rows.find((row) => row.token === PLAN).grantees.map(({ kind, id }) => [kind, id]).sort(), [["email", "cy@example.test"], ["user", "ada"]]);
  assert.equal((await opens(store, session("ada"), "notes/plan.md", PLAN)).view, true);
  assert.equal((await opens(store, session("ben"), "notes/plan.md", PLAN)).view, false);
});

test("a group opens for the people in it by its id, never for a later group of the same name", async () => {
  const { store, send } = object();
  assert.equal((await send("notes/plan.md", "file", [{ handle: "@crew", role: "edit" }], [{ handle: "@crew", grantee: { kind: "group", id: "g1" } }])).ok, true);
  assert.deepEqual(await opens(store, session("ben"), "notes/plan.md", PLAN), { view: true, edit: true });
  assert.equal((await opens(store, session("ada"), "notes/plan.md", PLAN)).view, false);
  // The group is deleted, and a new one takes its name with other people; the row still names the old one.
  store.members.put("members", [
    { userId: "ben", personalWorkspaceId: "pBen", role: "editor", groups: [], groupIds: [], at: 2 },
    { userId: "ada", personalWorkspaceId: "pAda", role: "member", groups: ["crew"], groupIds: ["g2"], at: 2 },
  ]);
  assert.deepEqual(await opens(store, session("ben"), "notes/plan.md", PLAN), { view: false, edit: false });
  assert.deepEqual(await opens(store, session("ada"), "notes/plan.md", PLAN), { view: false, edit: false });
  // A name brought from a copy made before is judged by the id as well.
  assert.deepEqual([...judgedReader(store.members, { userId: "ada", scope: "team", groups: [`@#${PLAN}`, `@#${PLAN}!edit`] }).tokens], ["@crew"]);
  // A member row sent before rows carried ids opens nothing by a group.
  store.members.put("members", [{ userId: "ben", personalWorkspaceId: "pBen", role: "editor", groups: ["crew"], at: 3 }]);
  assert.equal((await opens(store, session("ben"), "notes/plan.md", PLAN)).view, false);
});

test("an address opens only for the account it is known to be, and its note's other people keep theirs", () => {
  const named = [{ kind: "email", id: "ada@example.test", role: "edit" }, { kind: "email", id: "cy@example.test", role: "view" }];
  const { store } = object({ plan: named });
  const held = (who) => store.members.rowGrants.held(store.members.member(who)).names;
  assert.deepEqual([held("ada"), held("ben")], [[], []], "nobody known");
  store.grantFacts.put([{ kind: "email", id: "ada@example.test", value: "ada" }, { kind: "email", id: "cy@example.test", value: "cy" }], 5);
  assert.deepEqual([held("ada"), held("ben")], [[`@#${PLAN}`, `@#${PLAN}!edit`], []]);
});

test("in a chat's home only people named themselves, and every account only in the pinned workspace", () => {
  const mixed = [{ kind: "user", id: "ada", role: "view" }, { kind: "members", id: "members", role: "edit" }, { kind: "group", id: "g1", role: "edit" }];
  const held = (store, who) => store.members.rowGrants.held(store.members.member(who)).names;
  const open = object({ plan: mixed });
  assert.deepEqual(held(open.store, "ben"), [`@#${PLAN}`, `@#${PLAN}!edit`]);
  const home = object({ plan: mixed, at: "tex/Groups/blue-sky/plan.md" });
  assert.deepEqual([held(home.store, "ada"), held(home.store, "ben"), held(home.store, "olu")], [[`@#${PLAN}`], [], []]);
  const everyone = [{ kind: "accounts", id: "accounts", role: "view" }];
  assert.deepEqual(held(object({ plan: everyone }).store, "ben"), []);
  assert.deepEqual(held(object({ plan: everyone, accounts: true }).store, "ben"), [`@#${PLAN}`]);
});

test("a row found by one of its grants gives what that one gives, never what the others on it do", () => {
  const all = [{ kind: "user", id: "ada", role: "view" }, { kind: "email", id: "cy@example.test", role: "edit" }, { kind: "group", id: "g9", role: "edit" }, { kind: "accounts", id: "accounts", role: "edit" }];
  const { store } = object({ plan: all });
  store.members.put("members", [{ userId: "ada", personalWorkspaceId: "pAda", role: "member", groups: ["crew"], groupIds: ["g2"], at: 2 }]);
  assert.deepEqual(store.members.rowGrants.held(store.members.member("ada"))?.names, [`@#${PLAN}`]);
});

test("a name brought from before is dropped once the rows say otherwise, kept while they can't, and never added to by a guess", async () => {
  const brought = () => session("ada", { grantedGroups: new Set(["@elsewhere", `@#${PLAN}`, `@#${PLAN}!edit`]) });
  const lowered = object({ plan: [{ kind: "user", id: "ada", role: "view" }] });
  assert.deepEqual(await opens(lowered.store, brought(), "notes/plan.md", PLAN), { view: true, edit: false });
  const kept = brought();
  await opens(object({ equal: false, plan: [{ kind: "user", id: "ada", role: "view" }] }).store, kept, "notes/plan.md", PLAN);
  assert.deepEqual([...kept.grantedGroups], ["@elsewhere", `@#${PLAN}`, `@#${PLAN}!edit`]);
  // An owner's place opens rows that don't name them, so theirs are only added to.
  const owner = session("olu", { role: "owner", grantedGroups: new Set([`@#${PLAN}!edit`]) });
  await opens(object().store, owner, "notes/plan.md", PLAN);
  assert.deepEqual([...owner.grantedGroups], [`@#${PLAN}!edit`]);
});

test("a name the rows can't resolve for the person is neither given nor taken", async () => {
  const brought = [`@#${PLAN}`, `@#${PLAN}!edit`];
  const left = async (plan, { member, fact, role = "editor" } = {}) => {
    const { store } = object({ plan });
    store.members.put("members", [{ userId: "ben", personalWorkspaceId: "pBen", role, groups: ["crew"], at: 2, ...member }]);
    if (fact) store.grantFacts.put(fact, 5);
    const reading = session("ben", { grantedGroups: new Set(brought) });
    await opens(store, reading, "notes/plan.md", PLAN);
    const empty = session("ben");
    await opens(store, empty, "notes/plan.md", PLAN);
    assert.deepEqual([...empty.grantedGroups], [], "never given");
    return [...reading.grantedGroups];
  };
  const crew = [{ kind: "group", id: "g1", role: "edit" }];
  const fact = [{ kind: "group", id: "g1", value: "crew" }];
  // A member row kept before it carried ids: a group of one of their names keeps what they brought.
  assert.deepEqual(await left(crew, { fact }), brought);
  assert.deepEqual(await left([{ ...crew[0], role: "view" }], { fact }), brought.slice(0, 1), "only as much as the row gives");
  assert.deepEqual(await left(crew), [], "a group nothing is known of");
  assert.deepEqual(await left(crew, { fact: [{ ...fact[0], value: "others" }] }), []);
  assert.deepEqual(await left(crew, { fact: [{ kind: "group", id: "g1", value: null }] }), []);
  assert.deepEqual(await left(crew, { fact, member: { groupIds: [] } }), []);
  assert.deepEqual(await left(crew, { fact, member: { groups: [] } }), []);
  const mail = [{ kind: "email", id: "ben@example.test", role: "edit" }];
  assert.deepEqual(await left(mail), [], "an address with no account known keeps nobody on the row");
});

test("a chat's home is judged where the row stands now, not where it was when it was shared", () => {
  const { store } = object({ plan: [{ kind: "user", id: "ada", role: "view" }, { kind: "members", id: "members", role: "view" }] });
  assert.equal(store.members.rowGrants.held(store.members.member("ben"))?.names.length, 1);
  store.rows.put([{ id: "row-plan", noteId: PLAN, path: "tex/groups/blue/plan.md", kind: "file", at: 9 }]);
  assert.deepEqual(store.members.rowGrants.held(store.members.member("ben"))?.names, []);
  const room = store.members.rowGrants.heldByEach([store.members.member("ada"), store.members.member("ben")]);
  assert.deepEqual(room.map(({ names }) => names), [[`@#${PLAN}`], []]);
});

test("one person given twice, by account and by address, keeps the more", async () => {
  const { store, send } = object();
  const told = [{ handle: "ada@example.test", grantee: { kind: "user", id: "ada" } }, { handle: "ada", grantee: { kind: "user", id: "ada" } }];
  for (const [mine, theirs] of [["edit", "view"], ["view", "edit"]]) {
    assert.equal((await send("notes/plan.md", "file", [{ userId: "ada", role: mine }, { email: "ada@example.test", role: theirs }], told)).ok, true);
    assert.equal((await opens(store, session("ada"), "notes/plan.md", PLAN)).edit, true, `${mine} and ${theirs}`);
  }
});

test("every member, and a folder the object made, whose own id names it", async () => {
  const { store, send } = object();
  assert.equal((await send("made", "folder", [{ userId: "ada", role: "view" }], [{ handle: "ada", grantee: { kind: "user", id: "ada" } }])).ok, true);
  assert.deepEqual(await opens(store, session("ada"), "made/in.md", MADE), { view: true, edit: false });
  assert.equal((await opens(store, session("ben"), "made/in.md", MADE)).view, false);
  assert.equal((await send("made", "folder", [{ members: true, role: "edit" }])).ok, true);
  assert.deepEqual(await opens(store, session("ben"), "made/in.md", MADE), { view: true, edit: true });
});

test("what every account may open is asked for by itself: only its rows, only in the pinned workspace, never a chat's home", async () => {
  const ALL = { kind: "accounts", id: "accounts", role: "view" };
  const ask = async (store) => (await (await serveMembersCall(store, "ws.members.names", { everyAccount: true })).json()).everyAccount;
  assert.deepEqual(await ask(object({ plan: [ALL], accounts: true }).store), [`@#${PLAN}`]);
  assert.deepEqual(await ask(object({ plan: [{ kind: "user", id: "accounts", role: "view" }], accounts: true }).store), []);
  assert.deepEqual(await ask(object({ plan: [ALL] }).store), []);
  assert.deepEqual(await ask(object({ plan: [ALL], accounts: true, at: "tex/groups/calm-blue-fox/plan.md" }).store), []);
  assert.equal(await ask(object({ plan: [ALL], accounts: true, equal: false }).store), null);
});

test("whoever reads the pinned workspace as a guest holds what its own rows open to every account, whatever they brought", async () => {
  const ALL = { kind: "accounts", id: "accounts", role: "view" };
  const guest = (...names) => session("zed", { grantedGroups: new Set([READS_AS_GUEST, ...names]) });
  const view = async (made, reading) => (await opens(made.store, reading, "notes/plan.md", PLAN))?.view;
  assert.equal(await view(object({ plan: [ALL], accounts: true }), guest()), true);
  // Closed to every account since, and still named to somebody, so its rule is a name of its own.
  const closed = object({ plan: [{ kind: "user", id: "ada", role: "view" }], accounts: true });
  assert.equal(await view(closed, guest(`@#${PLAN}`)), false);
  assert.equal(await view(object({ plan: [ALL] }), guest()), false, "not the pinned workspace");
  const kept = guest(`@#${PLAN}`);
  await opens(object({ plan: [ALL], accounts: true, equal: false }).store, kept, "notes/plan.md", PLAN);
  assert.equal(kept.grantedGroups.has(`@#${PLAN}`), true, "kept while the rows can't say");
});

test("a chat with a home in the pinned workspace reads what is open to every account; one held to its home doesn't", async () => {
  const HOME = "0190aaaa-0000-7000-8000-0000000000ff";
  const home = [`@#${HOME}`, `@#${HOME}!edit`];
  const chat = (...names) => session("zed", { role: "editor", grantedGroups: new Set([READS_AS_CHAT]), chatNames: [READS_AS_CHAT, ...home, ...names] });
  const ALL = { kind: "accounts", id: "accounts", role: "view" };
  const read = async (plan, reading) => {
    const { view } = await opens(object({ plan, accounts: true }).store, reading, "notes/plan.md", PLAN);
    return [view, reading.chatNames.includes(`@#${PLAN}`)];
  };
  assert.deepEqual(await read([ALL], chat(READS_AS_GUEST)), [true, true]);
  assert.deepEqual(await read([ALL], chat()), [false, false]);
  const closed = chat(READS_AS_GUEST, `@#${PLAN}`);
  assert.deepEqual(await read([{ kind: "user", id: "ada", role: "view" }], closed), [false, false]);
  assert.deepEqual(closed.chatNames.filter((name) => name.includes(HOME)), home, "its home stays");
});

test("a second session of one request reads the pinned workspace by what its store's open was told, and no other reader's does", async () => {
  const ALL = { kind: "accounts", id: "accounts", role: "view" };
  const guest = (userId = "zed") => session(userId, { grantedGroups: new Set([READS_AS_GUEST]) });
  const chat = () => session("zed", { grantedGroups: new Set([READS_AS_CHAT]), chatNames: [READS_AS_CHAT, READS_AS_GUEST] });
  for (const [from, to, told] of [[guest(), guest(), true], [chat(), chat(), true], [guest(), guest("ada"), false], [guest(), session("zed"), false], [guest(), chat(), false], [chat(), guest(), false]]) {
    await opens(object({ plan: [ALL], accounts: true }).store, from, "notes/plan.md", PLAN);
    shareHeldNames(from, to);
    assert.equal([...to.grantedGroups, ...(to.chatNames ?? [])].includes(`@#${PLAN}`), told);
  }
});

test("no name is given while the rules held may not be the rows' own", () => {
  for (const equal of [true, false]) {
    const { store } = object({ equal, plan: [{ kind: "user", id: "ada", role: "view" }] });
    assert.deepEqual(store.members.rowGrants.held(store.members.member("ada"))?.names, equal ? [`@#${PLAN}`] : undefined);
  }
});

test("a session that doesn't read as its person is given no name", async () => {
  const { store, send } = object();
  await send("notes/plan.md", "file", [{ userId: "ada", role: "edit" }], [{ handle: "ada", grantee: { kind: "user", id: "ada" } }]);
  for (const actorClientId of ["a-connected-ai", "context_note_run"]) assert.equal(readsAsPerson(session("ada", { actorClientId })), true);
  for (const more of [
    { room: { askerCanEdit: true } }, { askerOwn: true }, { texChatId: "chat_1" }, { seatRun: { seat: "pos-1" } },
    { actorClientId: "context_texts_group" }, { actorClientId: "context_routines" }, { actorClientId: undefined }, { setupRead: true },
    { grantedGroups: new Set([READS_AS_GUEST]) }, { grantedGroups: new Set([READS_AS_CHAT]) }, { chatNames: ["one"] },
  ]) {
    const reading = session("ada", more);
    assert.equal(readsAsPerson(reading), false, JSON.stringify(more));
    await opens(store, reading, "notes/plan.md", PLAN);
    assert.equal([...reading.grantedGroups].some((name) => name.startsWith("@#0190")), false, JSON.stringify(more));
  }
});

test("a live tree that reads as the person shows what they were given since it opened; another reader's doesn't", async () => {
  const { store, send } = object();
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
  const watch = async (asPerson) => {
    tree.accept(new Request("https://x/tree", { headers: { [TREE_READER_HEADER]: JSON.stringify({ scope: "team", groups: [], deadline: 200_000, userId: "ada", asPerson }) } }));
    const ws = accepted.at(-1);
    await tree.message(ws, JSON.stringify({ t: "watch", folders: ["notes"] }));
    return () => ws.sent.at(-1).page?.entries.map((entry) => entry.path) ?? [];
  };
  const [person, bare, odd] = [await watch(true), await watch(undefined), await watch("yes")];
  assert.deepEqual([person(), bare(), odd()], [[], [], []]);
  await send("notes/plan.md", "file", [{ userId: "ada", role: "view" }], [{ handle: "ada", grantee: { kind: "user", id: "ada" } }]);
  await tree.flush();
  assert.deepEqual([person(), bare(), odd()], [["notes/plan.md"], [], []]);
  await send("notes/plan.md", "file", []);
  await tree.flush();
  assert.deepEqual(person(), []);
});

/** A group chat's session, its people as `[userId, role, names brought]`, as the control plane sends it. */
function chat(people, actorUserId = people[0][0], { from = "ws_one" } = {}) {
  const workspace = { workspaceId: "ws_one", slug: "one", role: "member", kind: "shared", grantedNames: [], people: people.map(([userId, role, grantedNames = []]) => ({ userId, role, tier: role === "owner" ? "private" : "team", grantedNames })) };
  return sessionFromPayload({ grantId: "g-chat", clientId: "context_texts_group", actorUserId, scopes: ["context:read", "context:write"], defaultWorkspaceId: from, workspaces: [workspace, ...(from === "ws_one" ? [] : [{ workspaceId: from, slug: "two", role: "member", kind: "shared", grantedNames: [] }])] }, null, "made-up-token-0123456789");
}
const user = (id, role = "view") => ({ kind: "user", id, role });

test("a group chat opens a note once every person in it is named, and no longer once one is taken off", async () => {
  const { store, send } = object();
  const told = ["ada", "ben"].map((handle) => ({ handle, grantee: { kind: "user", id: handle } }));
  const people = [["ada", "member"], ["ben", "editor"]];
  await send("notes/plan.md", "file", [{ userId: "ada", role: "edit" }], told);
  const one = chat(people);
  assert.deepEqual(await opens(store, one, "notes/plan.md", PLAN), { view: false, edit: false });
  assert.deepEqual([...one.room.asker.grantedGroups], [`@#${PLAN}`, `@#${PLAN}!edit`], "the asker alone could open it");
  await send("notes/plan.md", "file", [{ userId: "ada", role: "edit" }, { userId: "ben", role: "view" }], told);
  assert.deepEqual(await opens(store, chat(people), "notes/plan.md", PLAN), { view: true, edit: false });
  await send("notes/plan.md", "file", [{ userId: "ada", role: "edit" }, { userId: "olu", role: "edit" }], [...told, { handle: "olu", grantee: { kind: "user", id: "olu" } }]);
  assert.deepEqual(await opens(store, chat([["ada", "member"], ["olu", "owner"]]), "notes/plan.md", PLAN), { view: true, edit: true });
  // Names the control plane copied before somebody was taken off open nothing; a name the rows can't know stays.
  await send("notes/plan.md", "file", [{ userId: "ada", role: "edit" }]);
  const stale = chat(people.map(([id, role]) => [id, role, [`#${PLAN}`, "crew"]]));
  assert.equal(canSee("notes/plan.md", "team", [], new Map([["notes/plan.md", `@#${PLAN}`]]), stale.grantedGroups), true, "as it was brought");
  assert.deepEqual(await opens(store, stale, "notes/plan.md", PLAN), { view: false, edit: false });
  assert.deepEqual([...stale.grantedGroups], ["@crew"]);
});

test("asked about people who are no chat, the workspace gives each only what they are given", async () => {
  const { store } = object({ plan: [user("ada")] });
  const names = async (userIds) => (await (await serveMembersCall(store, "ws.members.names", { userIds })).json()).people;
  assert.deepEqual(await names(["olu", "ada", "zoe"]), [{ userId: "olu", role: "owner", names: [], unsure: [] }, { userId: "ada", role: "member", names: [`@#${PLAN}`], unsure: [] }, { userId: "zoe", role: null }]);
  store.marks = { behind: () => true };
  assert.deepEqual(await names(["ada"]), [{ userId: "ada", role: "member" }], "a narrowing still on its way");
  delete store.marks;
  for (const asked of [undefined, [], ["ada", 1]]) await assert.rejects(names(asked));
});

test("an owner in a chat holds what the others are given, but never in a chat's home", async () => {
  const people = [["olu", "owner"], ["ada", "member"]];
  assert.deepEqual(await opens(object({ plan: [user("ada", "edit")] }).store, chat(people), "notes/plan.md", PLAN), { view: true, edit: true });
  const at = "tex/groups/blue/plan.md";
  for (const asker of ["olu", "ada"]) assert.equal((await opens(object({ plan: [user("ada")], at }).store, chat(people, asker), at, PLAN)).view, false, asker);
  assert.equal((await opens(object({ plan: [user("ada"), user("olu")], at }).store, chat(people), at, PLAN)).view, true);
  // Two owners read everything but a sealed note only one of them was named on.
  const { store } = object({ plan: [user("olu")], at });
  store.members.put("members", [{ userId: "ada", personalWorkspaceId: "pAda", role: "owner", groups: [], at: 2 }]);
  assert.equal((await opens(store, chat([["olu", "owner"], ["ada", "owner"]]), at, PLAN)).view, false);
});

test("a chat opens nothing where one of its people left, or lost the place it was given", async () => {
  const plan = [user("ada"), user("ben")];
  const people = [["ben", "editor"], ["ada", "member"]];
  const change = async (row, room = people) => {
    const { store } = object({ plan });
    if (row === "ada") store.members.remove("members", ["ada"], 9);
    else if (row) store.members.put("members", [{ personalWorkspaceId: "p", groups: [], at: 9, ...row }]);
    return await opens(store, chat(room), "notes/plan.md", PLAN);
  };
  assert.equal((await change(null)).view, true);
  assert.equal(await change("ada"), null);
  assert.equal(await change({ userId: "ben", role: "member" }), null, "the asker may no longer write");
  assert.equal(await change({ userId: "olu", role: "member" }, [["ben", "editor"], ["olu", "owner"]]), null, "an owner no more");
});

test("a chat with a guest opens a workspace only while everybody it is read for is a member there, at the place it was given", async () => {
  const chatWithGuest = (readers, role = "member", asker = readers[0]?.userId ?? "ada") =>
    sessionFromPayload(normalizeSession({ grantId: "g-chat", clientId: "context_texts_group", actorUserId: asker, texChatId: "a".repeat(64), scopes: ["context:read", "context:write"], defaultWorkspaceId: "ws_one", workspaces: [{ workspaceId: "ws_one", slug: "one", role, kind: "shared", readers }] }), null, "made-up-token-0123456789");
  const opened = async (readers, role, change, asker) => {
    const { store } = object();
    if (change === "left") store.members.remove("members", ["ben"], 9);
    if (change === "stepped down") store.members.put("members", [{ userId: "olu", personalWorkspaceId: "pOlu", role: "editor", groups: [], at: 9 }]);
    if (change === "demoted") store.members.put("members", [{ userId: "ben", personalWorkspaceId: "pBen", role: "member", groups: [], at: 9 }]);
    return (await opens(store, chatWithGuest(readers, role, asker), "notes/plan.md", PLAN)) !== null;
  };
  const [ada, ben, olu] = [{ userId: "ada", role: "member" }, { userId: "ben", role: "editor" }, { userId: "olu", role: "owner" }];
  assert.equal(await opened([ada, ben]), true);
  assert.equal(await opened([ada, ben], "member", "left"), false);
  assert.equal(await opened([ada, { userId: "zoe", role: "member" }]), false);
  assert.equal(await opened([ben, ada], "editor"), true, "an asker's own place, beside a member");
  assert.equal(await opened([ben, olu], "editor", "demoted"), false);
  assert.equal(await opened([ben, olu], "editor", "stepped down"), false, "an owner no more");
  assert.equal(await opened([ada, ben], "editor"), false, "a row above whoever asks");
  assert.equal(await opened([ben], "editor", undefined, "olu"), false, "read for somebody else");
  for (const readers of [[], "ada", ["ada"], [{ userId: "ada" }]]) assert.throws(() => chatWithGuest(readers));
});

test("a chat keeps what it brought while the rows can't say, or where the object answers no room", async () => {
  const brought = () => chat([["ada", "member", [`#${PLAN}`]], ["ben", "editor", [`#${PLAN}`]]]);
  assert.equal((await opens(object({ equal: false, plan: [user("ada")] }).store, brought(), "notes/plan.md", PLAN)).view, true);
  const { store } = object({ plan: [user("ada"), user("ben")] });
  const reading = brought();
  const client = { open: async (userId) => ({ ...(await serveBindingCall(store, "ws.open", { userId }, "object").json()), encryption: "none" }) };
  assert.ok((await openedFromObject(reading, { GATEWAY_SECRET: "a-made-up-gateway-secret" }, {}, { client })).rules);
  assert.deepEqual([...reading.grantedGroups], [`@#${PLAN}`]);
});

test("a name the rows can't resolve for one of a chat's people stays with them, and with an owner beside them", async () => {
  const { store } = object({ plan: [{ kind: "group", id: "g1", role: "edit" }] });
  store.members.put("members", [{ userId: "ben", personalWorkspaceId: "pBen", role: "editor", groups: ["crew"], at: 2 }]);
  store.grantFacts.put([{ kind: "group", id: "g1", value: "crew" }], 5);
  const brought = [`#${PLAN}`, `#${PLAN}!edit`];
  assert.deepEqual(await opens(store, chat([["ben", "editor", brought], ["olu", "owner"]]), "notes/plan.md", PLAN), { view: true, edit: true });
  assert.deepEqual(await opens(store, chat([["ben", "editor"], ["olu", "owner"]]), "notes/plan.md", PLAN), { view: false, edit: false }, "never given");
});

test("a chat that names a workspace opened ahead of the call reads by the names that open was told", async () => {
  const { store } = object({ plan: [user("ada"), user("ben")] });
  const GONE = "0190aaaa-0000-7000-8000-00000000000c";
  const from = chat([["ada", "member", [`#${GONE}`]], ["ben", "editor", [`#${GONE}`]]], "ada", { from: "ws_two" });
  const openOnce = onceEach(async (target) => {
    await opens(store, target, "notes/plan.md", PLAN);
    return {};
  });
  prefetchNamedContexts(from, ["@one"], openOnce);
  const own = {};
  attachContextOpener(own, from, { env: {}, controlPlane: {}, origin: "https://x.test", openOnce, pinnedName: "@pin" });
  const { session: named } = await own.openContext("@one");
  assert.deepEqual([[...named.grantedGroups], [...named.room.asker.grantedGroups]], [[`@#${PLAN}`], [`@#${PLAN}`]]);
});

test("the gateway's own client asks the object about the chat's people", async () => {
  let asked = null;
  const stub = { fetch: async (request, init) => { asked = JSON.parse(await new Request(request, init).text()); return Response.json({}); } };
  const client = workspaceClient({ WORKSPACE_STORE: { idFromName: (name) => name, get: () => stub } }, "ws_one");
  await client.open("ada", { room: ["ada", "ben"] });
  assert.deepEqual(asked?.room, ["ada", "ben"]);
});
