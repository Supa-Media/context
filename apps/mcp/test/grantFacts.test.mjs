// Who the groups and addresses on a workspace's rows are (`src/workspaceStore/grantFacts.js`), and how `rowNames.js`
// reads a list by them. Every id is made up.
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { keepRules } from "../src/workspaceStore/accessWrite.js";
import { grantFacts } from "../src/workspaceStore/grantFacts.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { memberRowGrants } from "../src/workspaceStore/rowNames.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { durableSqlite } from "./durableSqlite.mjs";

const PLAN = "0190aaaa-0000-7000-8000-00000000000a";
const NAME = `@#${PLAN}`;

function object(grantees, linkedFrom = { pointing: [], unparsed: [] }) {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  const facts = grantFacts(sql);
  const members = workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows, facts) });
  rows.setHome("object");
  rows.put([{ id: "row-plan", noteId: PLAN, path: "notes/plan.md", kind: "file", at: 1 }]);
  access.put({ version: 5, rows: [{ token: PLAN, kind: "file", path: "notes/plan.md", base: "private", grantees }], pending: [], accounts: false, sealsChats: false, moving: 0 });
  access.recordParity({ version: 5, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
  keepRules({ rows, access, now: 5 }, 5);
  members.put("members", [
    { userId: "ada", personalWorkspaceId: "pAda", role: "member", groups: ["crew"], at: 1 },
    { userId: "ben", personalWorkspaceId: "pBen", role: "member", groups: ["cast"], at: 1 },
  ]);
  members.setHome("object");
  const store = { sql, transact, rows, access, members, grantFacts: facts, facts: { links: ({ sources, names }) => ({ served: true, candidates: typeof linkedFrom === "function" ? linkedFrom(sources, names) : linkedFrom }) } };
  const call = async (op, fields) =>
    await serveWorkspaceStore(store, new Request("https://x/", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "w1", ...fields }) }));
  const ask = async (op, fields) => await (await call(op, fields)).json();
  const send = async (sent, at) => {
    const answer = await call("ws.grantFacts.put", { rows: sent, at });
    return { status: answer.status, ...(await answer.json()) };
  };
  return { ask, send, rows, access, facts, members, holds: (userId) => members.rowGrants.names(members.member(userId), new Set([NAME])).has(NAME) };
}

test("a group's grant is read by the members of that group", async () => {
  const at = object([{ kind: "group", id: "g1", role: "view" }]);
  assert.deepEqual([at.holds("ada"), at.holds("ben")], [true, true], "not known yet: as brought");
  assert.equal((await at.send([{ kind: "group", id: "g1", value: "Crew" }], 10)).kept, true);
  assert.deepEqual([at.holds("ada"), at.holds("ben")], [true, false]);
  at.members.put("members", [{ userId: "ada", personalWorkspaceId: "pAda", role: "member", groups: ["cast"], at: 2 }]);
  assert.equal(at.holds("ada"), false);
});

test("a group name no member row has carried is not known", async () => {
  const at = object([{ kind: "group", id: "g1", role: "view" }]);
  await at.send([{ kind: "group", id: "g1", value: "renamed" }], 10);
  assert.deepEqual([at.holds("ada"), at.holds("ben")], [true, true]);
  await at.send([{ kind: "group", id: "g1", value: null }], 11);
  assert.deepEqual([at.holds("ada"), at.holds("ben")], [false, false]);
});

test("an address's grant is read by the account that holds it", async () => {
  const at = object([{ kind: "email", id: "Ada@example.com", role: "view" }]);
  assert.deepEqual([at.holds("ada"), at.holds("ben")], [true, true], "not known yet: as brought");
  await at.send([{ kind: "email", id: "ada@example.com", value: "ada" }], 10);
  assert.deepEqual([at.holds("ada"), at.holds("ben")], [true, false]);
  await at.send([{ kind: "email", id: "ada@example.com", value: null }], 11);
  assert.deepEqual([at.holds("ada"), at.holds("ben")], [false, false]);
});

test("the latest read is kept, whole, and a malformed one is not", async () => {
  const at = object([]);
  await at.send([{ kind: "group", id: "g1", value: "crew" }, { kind: "group", id: "g2", value: "cast" }], 10);
  assert.equal((await at.send([], 9)).kept, false);
  assert.equal(at.facts.of("group", "g1"), "crew");
  assert.notEqual((await at.send(Array.from({ length: 1001 }, (_, index) => ({ kind: "group", id: `g${index}`, value: "crew" })), 11)).status, 200);
  assert.notEqual((await at.send([{ kind: "user", id: "ada", value: "ada" }], 11)).status, 200);
  assert.equal(at.facts.of("group", "g1"), "crew");
  assert.equal((await at.send([{ kind: "group", id: "g2", value: "cast" }], 12)).kept, true);
  assert.deepEqual([at.facts.of("group", "g1"), at.facts.of("group", "g2")], [undefined, "cast"]);
});

test("who the rows name, and whether a note stays inside the workspace, are this object's to say", async () => {
  const ask = async (grantees, { op = "ws.access.outside", path = "notes/plan.md", facts = [] } = {}) => {
    const at = object(grantees);
    at.facts.put(facts, 1);
    return await at.ask(op, { path });
  };
  const named = await ask([{ kind: "group", id: "g1", role: "view" }, { kind: "email", id: "Cy@Home.example", role: "view" }, { kind: "user", id: "ada", role: "view" }], { op: "ws.access.named" });
  assert.deepEqual(named, { groups: [{ id: "g1", rows: 1 }], emails: ["cy@home.example"] });

  const note = { outside: false, ids: ["notes", PLAN, "notes/plan.md"] };
  for (const inside of [[], [{ kind: "group", id: "g1", role: "view" }], [{ kind: "members", id: "members", role: "edit" }], [{ kind: "user", id: "ada", role: "view" }]]) assert.deepEqual(await ask(inside), note);
  assert.deepEqual(await ask([{ kind: "email", id: "ada@home.example", role: "view" }], { facts: [{ kind: "email", id: "ada@home.example", value: "ada" }] }), note);
  for (const outside of [{ kind: "user", id: "cy" }, { kind: "email", id: "cy@home.example" }, { kind: "accounts", id: "accounts" }]) {
    assert.equal((await ask([{ ...outside, role: "view" }])).outside, true, outside.kind);
  }
  assert.deepEqual(await ask([], { path: "notes/other.md" }), { outside: true, ids: [] });

  // A folder's list reaches every note under it, and no note beside it.
  const at = object([]);
  at.rows.put([{ id: "row-notes", noteId: "folder-notes", path: "notes", kind: "folder", at: 1 }, { id: "row-b", noteId: "note-b", path: "notes-b.md", kind: "file", at: 1 }]);
  at.access.put({ version: 6, rows: [{ token: "folder-notes", kind: "folder", path: "notes", base: "private", grantees: [{ kind: "user", id: "cy", role: "view" }] }], pending: [], accounts: false, sealsChats: false, moving: 0 });
  assert.deepEqual(await at.ask("ws.access.outside", { path: "notes/plan.md" }), { outside: true, ids: ["folder-notes", "notes", PLAN, "notes/plan.md"] });
  assert.deepEqual(await at.ask("ws.access.outside", { path: "notes-b.md" }), { outside: false, ids: ["note-b", "notes-b.md"] });

  // A note shared with a person opens what it links to, so a note linking here is named too. Links it can't tell, or the site: outside.
  const asked = [];
  const linked = object([], (sources, names) => {
    asked.push([sources, names]);
    return { pointing: ["notes-b.md"], unparsed: ["notes/unread.md", "notes/plan.md"] };
  });
  linked.rows.put([{ id: "row-b", noteId: "note-b", path: "notes-b.md", kind: "file", at: 1 }, { id: "row-site", path: "website", kind: "folder", at: 1 }, { id: "row-page", noteId: "page", path: "website/index.md", kind: "file", at: 1 }]);
  assert.deepEqual((await linked.ask("ws.access.outside", { path: "notes/plan.md" })).ids.slice(-3), ["note-b", "notes-b.md", "notes/unread.md"]);
  assert.deepEqual(asked, [[["notes/plan.md", "plan.md"], ["plan"]]], "as the folders above it would write it");
  assert.equal((await linked.ask("ws.access.outside", { path: "website/index.md" })).outside, true);
  assert.equal((await object([], null).ask("ws.access.outside", { path: "notes/plan.md" })).outside, true);
});
