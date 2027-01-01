/**
 * `move_note` between a workspace on a computer and one in the cloud (`src/tools/moves/acrossComputer.js`), with the
 * real relay and gateway on one side and a real workspace object on the other. Fake values throughout.
 *
 * Sabotage, each confirmed to fail a case here: put the original in the trash without its version; make the copy before
 * asking whether the name is free; leave out the tier; let an editor take a note out.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createControlPlane } from "../src/controlPlane/index.js";
import { resolveAgentSession } from "../src/http/agentSession.js";
import { storeForSession } from "../src/session.js";
import { frontDoorWorld, liveAt, skip } from "./frontDoorWorld.mjs";
import { localWorld } from "./localWorld.mjs";

const NOTE = "0199a000-0000-7000-8000-000000000001";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "", visibility: "private" }, { prefix: "open", visibility: "team" }], notes: [] };
const ROWS = [
  { id: "d-open", path: "open", kind: "folder", at: 1 },
  { id: NOTE, path: "open/plan.md", kind: "file", at: 2, storageKey: `notes/${NOTE}.md`, noteId: NOTE, etag: "e-plan" },
];

/** The cloud workspace's backup bucket: it takes every write and holds nothing anybody reads. */
globalThis.fetch = async (_url, init) => init?.method === "PUT" ? new Response(null, { headers: { ETag: '"kept"' } }) : new Response(null, { status: 404 });

/** The owner's own computer, connected, beside their cloud workspace, `@cloud`. */
async function world() {
  const door = await frontDoorWorld({ rules: RULES, rows: ROWS, bodies: [[`notes/${NOTE}.md`, "# Plan\n\nten litres\n"]], backfilled: true });
  const held = await door.client.bodies.head(`notes/${NOTE}.md`);
  door.object.store.rows.put([{ ...ROWS[1], at: 3, etag: held.etag }]);
  door.object.store.access.put({ version: 1, rows: [{ token: "d-open", kind: "folder", path: "open", base: "team", grantees: [] }] });
  door.object.store.access.recordParity({ version: 1, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
  door.object.store.members.put("members", [{ userId: "owner", personalWorkspaceId: "pAlice", role: "owner", groups: [], at: 2 }]);
  const request = new Request("https://gateway.test/mcp", { headers: { authorization: `Bearer ${door.token}` } });
  const signedIn = await resolveAgentSession(request, { slug: null, controlPlane: createControlPlane(door.env), env: door.env });
  const w = localWorld({
    openCloud: async (target) => {
      const store = await storeForSession(signedIn, door.env, createControlPlane(door.env));
      store.actor = { workspaceId: "pAlice", workspaceKind: "shared", role: target.role, userId: "uAlice", clientId: "mcp_client", grantId: "gAlice", name: "@cloud" };
      return store;
    },
  });
  for (const rows of Object.values(w.people)) for (const row of rows) if (row.slug === "cloud") row.workspaceId = "pAlice";
  await w.connect();
  const call = (args, who, extra) => w.tool("move_note", { context: undefined, ...args }, who, extra);
  const at = (path, context = "@studio") => w.tool("read_note", { context, path });
  const trashed = () => door.object.store.rows.list().rows.filter((row) => row.path.startsWith(".context/trash/") && row.kind === "file");
  return { ...w, door, call, at, trashed, save: (path, content) => w.tool("write_note", { path, content }) };
}
const etagOf = ({ text }) => /^etag: (\S+)/.exec(text)[1];
const UP = { source: "ideas/tank.md", source_context: "@studio", destination: "open/tank.md", destination_context: "@cloud" };
const DOWN = { source: "open/plan.md", source_context: "@cloud", destination: "work/plan.md", destination_context: "@studio" };

test("from a computer to the cloud: a new note there, private as it was, and the old one in the trash", { skip }, async () => {
  const w = await world();
  await w.save("ideas/tank.md", "# Tank\n\n![[tank.png]]\n");
  const etag = etagOf(await w.at("ideas/tank.md"));
  const said = await w.call({ ...UP, expected_source_etag: etag });
  assert.equal(said.error, false, said.text);
  assert.match(said.text, /^moved: @studio\/ideas\/tank\.md → @cloud\/open\/tank\.md \(etag @cloud:\S+\)\nvisibility: private\nthe old copy is in the trash of @studio/);
  assert.match(said.text, /not moved with it: its pictures/);
  const there = await w.at("open/tank.md", "@cloud");
  assert.match(there.text, /visibility: private[\s\S]*# Tank/, "a team folder didn't open it");
  assert.equal((await w.at("ideas/tank.md")).text, "not found");
  assert.match((await w.at("trash/tank.md")).text, /# Tank/);
});

test("from the cloud to a computer", { skip }, async () => {
  const w = await world();
  const etag = etagOf(await w.at("open/plan.md", "@cloud"));
  const said = await w.call({ ...DOWN, expected_source_etag: etag });
  assert.equal(said.error, false, said.text);
  assert.match(said.text, /^moved: @cloud\/open\/plan\.md → @studio\/work\/plan\.md \(etag @studio:\S+\)\nvisibility: private/);
  assert.match((await w.at("work/plan.md")).text, /ten litres/);
  assert.equal(liveAt(w.door, "open/plan.md"), null);
  assert.deepEqual(w.trashed().map((row) => row.path.split("/").slice(3).join("/")), ["open/plan.md"]);
});

test("the computer's workspace may be the one context names, and a move inside it is an ordinary one", { skip }, async () => {
  const w = await world();
  await w.save("a.md", "a");
  assert.match((await w.call({ source: "a.md", destination: "b.md", context: "@studio", destination_context: "@studio" })).text, /^moved: a\.md → b\.md/);
  const said = await w.call({ source: "b.md", destination: "open/b.md", context: "@studio", destination_context: "@cloud" });
  assert.match(said.text, /^moved: @studio\/b\.md → @cloud\/open\/b\.md/);
});

test("nothing moves onto a name that is taken, from an old version, or from nowhere", { skip }, async () => {
  const w = await world();
  await w.save("ideas/tank.md", "tank");
  assert.match((await w.call({ ...UP, destination: "open/plan.md" })).text, /destination already exists: @cloud\/open\/plan\.md/);
  await w.save("work/plan.md", "mine");
  assert.match((await w.call(DOWN)).text, /destination already exists: @studio\/work\/plan\.md/);
  const old = etagOf(await w.at("ideas/tank.md"));
  await w.tool("write_note", { path: "ideas/tank.md", content: "tank two", expected_etag: old });
  assert.match((await w.call({ ...UP, expected_source_etag: old })).text, /^conflict: source changed/);
  assert.match((await w.call({ ...UP, source: "ideas/none.md" })).text, /not moved: not found/);
  assert.match((await w.call({ ...UP, destination: "open/tank.csv" })).text, /invalid path/);
  assert.match((await w.at("ideas/tank.md")).text, /tank two/);
  assert.match((await w.at("work/plan.md")).text, /mine/);
  assert.equal(liveAt(w.door, "open/tank.md"), null);
  assert.notEqual(liveAt(w.door, "open/plan.md"), null);
  assert.deepEqual(w.trashed(), []);
});

test("only an owner who reads private notes takes a note out", { skip }, async () => {
  const w = await world();
  await w.save("ideas/tank.md", "tank");
  w.people.editor.push({ workspaceId: "pAlice", slug: "cloud", role: "editor", kind: "shared", grantedNames: [] });
  assert.match((await w.call(UP, "editor")).text, /needs owner access there/);
  assert.match((await w.call(DOWN, "editor")).text, /needs owner access there/);
  assert.match((await w.call(UP, "owner", { grant: { scopes: ["context:read", "context:write"] } })).text, /owner access/);
  assert.match((await w.call(UP, "owner", { grant: { scopes: ["context:read", "context:private"] } })).text, /permission denied/);
  assert.match((await w.call(UP, "stranger")).text, /no access to that context/);
  assert.match((await w.call(UP, "owner", { grant: { clientId: "tex_texts" } })).text, /can't open it/);
  assert.match((await w.at("ideas/tank.md")).text, /tank/);
  assert.notEqual(liveAt(w.door, "open/plan.md"), null);
});

test("a note changed while it is being moved keeps its original, and both places are said", { skip }, async () => {
  const w = await world();
  await w.save("ideas/tank.md", "tank");
  w.config.onCommand = (command) => {
    if (command.op !== "move") return undefined;
    w.config.onCommand = null;
    return "gone";
  };
  const lost = await w.call(UP);
  assert.equal(lost.error, true);
  assert.match(lost.text, /^copied, but the old one may still be there/);
  assert.match(lost.text, /@cloud\/open\/tank\.md[\s\S]*@studio\/ideas\/tank\.md/);
});

test("a computer that is asleep moves nothing, either way", { skip }, async () => {
  const w = await world();
  await w.save("ideas/tank.md", "tank");
  w.config.silent = true;
  w.config.time += 120_000;
  for (const move of [UP, DOWN]) assert.match((await w.call(move)).text, /not moved: @studio is on your computer.*asleep/);
  assert.notEqual(liveAt(w.door, "open/plan.md"), null);
  assert.equal(liveAt(w.door, "open/tank.md"), null);
});

test("a dry run says what would move and moves nothing", { skip }, async () => {
  const w = await world();
  await w.save("ideas/tank.md", "tank");
  const said = await w.call({ ...UP, dry_run: true });
  assert.match(said.text, /@studio\/ideas\/tank\.md → @cloud\/open\/tank\.md/);
  assert.match((await w.at("ideas/tank.md")).text, /tank/);
  assert.equal(liveAt(w.door, "open/tank.md"), null);
});

test("a team note stays the team's in a team folder, and is private in a private one", { skip }, async () => {
  const w = await world();
  await w.save("ideas/tank.md", "tank");
  await w.save("ideas/reef.md", "reef");
  for (const path of ["ideas/tank.md", "ideas/reef.md"]) {
    const id = etagOf(await w.at(path)).split(":")[1].replace(/-\d+$/, "");
    w.mac.share({ id, open: true, team: true, kept: [] });
  }
  assert.match((await w.call(UP)).text, /^moved:[^\n]*\nvisibility: team\n/);
  assert.match((await w.call({ ...UP, source: "ideas/reef.md", destination: "mine/reef.md" })).text, /^moved:[^\n]*\nvisibility: private\n/);
});

test("a cloud note with editing history moves; one saved during the move keeps its original", { skip }, async () => {
  const w = await world();
  const etag = async () => etagOf(await w.at("open/plan.md", "@cloud"));
  const write = async (content, expected_etag) => w.tool("write_note", { context: "@cloud", path: "open/plan.md", content, expected_etag });
  assert.match((await write("# Plan\n\ntwenty litres\n", await etag())).text, /^written/);
  w.config.onCommand = async (command) => {
    if (command.op !== "create" || command.kind !== "note") return;
    w.config.onCommand = null;
    assert.match((await write("# Plan\n\nthirty litres\n", await etag())).text, /^written/);
  };
  const raced = await w.call(DOWN);
  assert.match(raced.text, /^copied, but the old one may still be there: the note changed while it was being moved/);
  assert.notEqual(liveAt(w.door, "open/plan.md"), null);
  assert.match((await w.at("open/plan.md", "@cloud")).text, /thirty litres/);
  assert.match((await w.at("work/plan.md")).text, /twenty litres/);
  const said = await w.call({ ...DOWN, destination: "work/plan two.md", expected_source_etag: await etag() });
  assert.equal(said.error, false, said.text);
  assert.match((await w.at("work/plan two.md")).text, /thirty litres/);
});

test("a dry run inside one cloud workspace moves nothing, whichever way it is named", { skip }, async () => {
  const w = await world();
  const said = await w.call({ source: "open/plan.md", destination: "open/other.md", source_context: "@cloud", destination_context: "@cloud", dry_run: true });
  assert.match(said.text, /preflight|dry run/, said.text);
  assert.notEqual(liveAt(w.door, "open/plan.md"), null);
  assert.equal(liveAt(w.door, "open/other.md"), null);
});

test("a private note is not put in a folder on somebody else's computer, where the folder's people would read it", { skip }, async () => {
  const w = await world();
  await w.save("shared/first.md", "first");
  const folder = [...(await (await w.app({ op: "list" })).json()).result].find((row) => row.name === "shared");
  await w.app({ op: "share", id: folder.id, kind: "folder", base: "team", people: [], expected: 0 });
  w.people.editor.push({ workspaceId: "pAlice", slug: "cloud", role: "owner", kind: "shared", grantedNames: [] });
  await w.tool("write_note", { context: "@cloud", path: "mine/secret.md", content: "secret" });
  const secret = { source: "mine/secret.md", source_context: "@cloud", destination: "shared/secret.md", destination_context: "@studio" };
  assert.match((await w.call({ ...secret, dry_run: true }, "editor")).text, /the note is private/);
  const said = await w.call(secret, "editor");
  assert.match(said.text, /^not moved: the note is private, and what you make in @studio is open to everybody/);
  assert.equal((await w.at("shared/secret.md")).text, "not found");
  assert.notEqual(liveAt(w.door, "mine/secret.md"), null);
  assert.match((await w.call(secret)).text, /^moved:[^\n]*\nvisibility: private/, "its own owner's is private there");
});
