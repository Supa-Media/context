// A workspace member's edit grant, judged by the workspace object itself (`src/workspaceStore/rowNames.js` `mayEdit`,
// `ws.access.edit`): the object-side door the gateway's save route asks. Covers a note and a folder grant, a note row
// overriding its folder, a closed private subfolder, a revoked grant, a group and an address grant (and an unknown
// fact failing closed), an unsettled rule set, and the object's own door refusing another workspace. Fake ids only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { grantFacts } from "../src/workspaceStore/grantFacts.js";
import { keepRules, writeAccess } from "../src/workspaceStore/accessWrite.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { memberRowGrants } from "../src/workspaceStore/rowNames.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { durableSqlite } from "./durableSqlite.mjs";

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
