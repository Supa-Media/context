// One rule for a row's tier, whoever sets it (`set_visibility`, `set_folder_visibility`, `write_note`, the app):
// `ws.write.access` with `tier` (`src/workspaceStore/accessWrite.js`) beside `ws.write.noteVisibility`, then the tools
// themselves read back through every route. Every name and id is made up.
import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { createPrivacyMethods } from "../src/controlPlane/privacy.js";
import { setUpWorldPerson, setUpWorldWorkspace } from "../src/benchWorld/objects.js";
import { benchBindingAnswer } from "../src/searchBench/world.js";
import { WORLD_BUCKETS } from "../src/store/factory.js";
import { objectFirstSetAccess } from "../src/store/objectAccess.js";
import { texBucket } from "../src/texStore/wire.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { keepRules, writeAccess } from "../src/workspaceStore/accessWrite.js";
import { workspaceClient, workspaceStub } from "../src/workspaceStore/api.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { writeNoteVisibility } from "../src/workspaceStore/noteVisibility.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { fakeAi, namespace } from "./benchObjects.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const FOLDER = "0190aaaa-0000-7000-8000-0000000000f0";
const PLAN = "0190aaaa-0000-7000-8000-00000000000a";
const OWNER = { role: "owner", userId: "user-owner" };
const user = (id, role = "view") => ({ kind: "user", id, role });
const MEMBERS = { kind: "members", id: "members", role: "view" };
const ACCOUNTS = { kind: "accounts", id: "accounts", role: "view" };

function object({ folder = "team", base = null, grantees = [], accounts = false } = {}) {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  rows.put([
    { id: "row-folder", noteId: FOLDER, path: "projects", kind: "folder", at: 1 },
    { id: "row-plan", noteId: PLAN, path: "projects/plan.md", kind: "file", at: 1 },
  ]);
  access.put({
    version: 5,
    rows: [
      { token: FOLDER, kind: "folder", path: "projects", base: folder, grantees: [] },
      { token: PLAN, kind: "file", path: "projects/plan.md", base, grantees },
    ],
    pending: [], accounts, sealsChats: false, moving: 0,
  });
  access.recordParity({ version: 5, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
  const ctx = { rows, access, now: 10 };
  keepRules(ctx, 5);
  const row = (token = PLAN) => {
    const { base: held, grantees: list } = access.set().rows.find((record) => record.token === token) ?? { base: null, grantees: [] };
    return { base: held, list: list.map(({ kind, id, role }) => `${kind}:${id}:${role}`).sort() };
  };
  const tier = (value, { path = "projects/plan.md", actor = OWNER, base: sent = value, kind } = {}) =>
    writeAccess({ ...ctx, now: 20 }, { path, base: sent, tier: value, actor, workspaceKind: "shared", ...(kind ? { kind } : {}) }).answer;
  return { ctx, row, tier };
}

const LISTS = { nobody: [], members: [MEMBERS], "members and a person": [{ ...MEMBERS, role: "edit" }, user("ada", "edit")], people: [user("ada"), { kind: "group", id: "crew", role: "view" }, { kind: "email", id: "bo@example.com", role: "view" }] };

for (const [label, grantees] of Object.entries(LISTS)) {
  test(`one rule for a tier: ${label}`, () => {
    for (const folder of ["team", "private"]) {
      for (const base of [null, "private", "team"]) {
        for (const visibility of ["private", "team"]) {
          const app = object({ folder, base, grantees });
          const tool = object({ folder, base, grantees });
          const answer = writeNoteVisibility({ ...app.ctx, now: 20 }, { path: "projects/plan.md", visibility, actor: OWNER }).answer;
          assert.ok(answer.ok || answer.code === "DEFER");
          // The gateway sends `inherit` where the folder gives the tier already.
          assert.equal(tool.tier(visibility, { base: visibility === folder ? "inherit" : visibility }).ok, true);
          assert.deepEqual(tool.row(), app.row(), `${folder}/${base} to ${visibility}`);
        }
      }
    }
  });
}

test("a folder's tier keeps the people named on it and no built-in grant", () => {
  const at = object();
  writeAccess({ ...at.ctx, now: 11 }, { path: "projects", base: "private", grantees: [MEMBERS, user("ada")], actor: OWNER, workspaceKind: "shared" });
  assert.equal(at.tier("private", { path: "projects", kind: "folder" }).ok, true);
  assert.deepEqual(at.row(FOLDER), { base: "private", list: ["user:ada:view"] });
});

test("a folder set to the tier it is in already keeps a base of its own", () => {
  const { ctx, row } = object({ folder: "private" });
  writeAccess({ ...ctx, now: 11 }, { path: "projects", base: "inherit", actor: OWNER, workspaceKind: "shared" });
  assert.equal(row(FOLDER).base, null);
  assert.equal(writeAccess({ ...ctx, now: 12 }, { path: "projects", base: "private", tier: "private", kind: "folder", actor: OWNER, workspaceKind: "shared" }).answer.ok, true);
  assert.equal(row(FOLDER).base, "private");
});

test("a personal workspace's Tex folder takes no team tier, whatever base comes with it", () => {
  const { ctx } = object();
  ctx.rows.put([{ id: "row-tex", path: "tex", kind: "folder", role: "tex", at: 1 }, { id: "row-list", noteId: "0190aaaa-0000-7000-8000-0000000000c1", path: "tex/list.md", kind: "file", at: 1 }]);
  const set = (base) => writeAccess({ ...ctx, now: 11 }, { path: "tex/list.md", base, tier: "team", actor: OWNER, workspaceKind: "personal" }).answer;
  assert.equal(set("team").code, "FORBIDDEN");
  assert.equal(set("inherit").code, "FORBIDDEN");
});

test("a shared workspace's folder named tex takes a team tier; a personal one's does not", async () => {
  for (const [workspaceKind, expected] of [["shared", true], ["personal", false], [null, false]]) {
    const { ctx } = object();
    ctx.rows.put([{ id: "row-tex", path: "tex", kind: "folder", at: 1 }, { id: "row-list", noteId: "0190aaaa-0000-7000-8000-0000000000c1", path: "tex/list.md", kind: "file", at: 1 }]);
    const client = { write: { access: async (body) => writeAccess({ ...ctx, now: 20 }, body).answer } };
    const set = objectFirstSetAccess(async () => assert.fail("the object decides"), { client, home: "object", role: "owner", userId: "user-owner", canWrite: true, workspaceId: "ws", workspaceKind });
    // The gateway sends `inherit` where the folder gives the tier already.
    assert.equal((await set({ path: "tex/list.md", base: "inherit", tier: "team" })).ok, expected, `${workspaceKind}`);
  }
});

test("the control plane is sent the tier with its base", async () => {
  const sent = [];
  const authority = createPrivacyMethods({ post: async (_route, body) => (sent.push(body), { ok: true, version: 2 }) }).privacyAuthority({ accessToken: "token" }, CLUB, {});
  await authority.setAccess({ path: "projects/plan.md", base: "inherit", tier: "team" });
  assert.equal(sent[0].tier, "team");
  await authority.setAccess({ path: "projects/plan.md", base: "inherit" });
  assert.equal("tier" in sent[1], false);
});

test("an editor's tier changes no list", () => {
  const editor = { role: "editor", userId: "user-editor" };
  const at = object({ base: "private", grantees: [MEMBERS] });
  assert.equal(at.tier("private", { actor: editor }).code, "FORBIDDEN");
  assert.equal(at.tier("team", { actor: editor, base: "team" }).ok, true);
  assert.deepEqual(at.row(), { base: "team", list: ["members:members:view"] });
  const named = object({ grantees: [user("ada")] });
  assert.equal(named.tier("private", { actor: editor }).ok, true);
  assert.deepEqual(named.row(), { base: "private", list: ["user:ada:view"] });
});

test("where every account may be let in, an owner's team is the control plane's", () => {
  for (const folder of ["team", "private"]) {
    const at = object({ folder, base: "team", grantees: [ACCOUNTS, user("ada")], accounts: true });
    const before = at.row();
    assert.equal(at.tier("team", { base: folder === "team" ? "inherit" : "team" }).code, "NOT_READY");
    assert.deepEqual(at.row(), before);
    assert.equal(at.tier("private").ok, true);
    assert.deepEqual(at.row(), { base: "private", list: ["user:ada:view"] });
  }
});

test("a tier comes with a base and no list", () => {
  const at = object();
  for (const body of [{ tier: "inherit", base: "inherit" }, { tier: "private" }, { tier: "private", base: "private", grantees: [] }]) {
    assert.throws(() => writeAccess(at.ctx, { path: "projects/plan.md", actor: OWNER, workspaceKind: "shared", ...body }));
  }
});

const PLACE = "spring-plans";
const NOTE = `${PLACE}/plan.md`;
const CLUB = "wsClub";
const FLAG = "notes.app-visibility-in-objects";

async function world() {
  const env = { BENCH_WORLD: true, GATEWAY_SECRET: "g".repeat(40), CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "c".repeat(40), SEARCH_SUBREQUEST_BUDGET: "600", AI: fakeAi() };
  env.WORKSPACE_STORE = env.SEARCH_BENCH = namespace(env);
  env[WORLD_BUCKETS] = (id) => texBucket(workspaceStub(env, id));
  const roles = { oz: "owner", bo: "member", cy: "member" };
  const tokens = {};
  const member = (name, role) => ({ userId: `u_${name}`, personalWorkspaceId: `ws_${name}`, role, groups: [] });
  const club = { workspaceId: CLUB, slug: "club", name: "club", kind: "shared", heldBack: [], notes: { [NOTE]: "# Plan\n\nzebracorn opens in spring.\n" }, members: Object.entries(roles).map(([name, role]) => member(name, role)) };
  await setUpWorldWorkspace(env, club, 1000);
  for (const [name, role] of Object.entries(roles)) {
    const own = { workspaceId: `ws_${name}`, slug: name, name, kind: "personal", heldBack: [], notes: { "hi.md": "# Hi\n" }, members: [member(name, "owner")] };
    await setUpWorldWorkspace(env, own, 1000);
    const scopes = ["context:read", "context:write", ...(role === "owner" ? ["context:private"] : [])];
    const grants = [{ clientId: "claude-ai", clientName: "Claude", scopes }, { clientId: "context_console", clientName: "Context", scopes }];
    const made = await setUpWorldPerson(env, { userId: `u_${name}`, personalWorkspaceId: own.workspaceId, reach: [{ workspace: own, role: "owner", groups: [] }, { workspace: club, role, groups: [] }], grants }, { at: 1000, expiresAt: Date.now() + 3.6e6 });
    tokens[name] = { ai: made.find((grant) => grant.clientId === "claude-ai").token, app: made.find((grant) => grant.clientId === "context_console").token };
  }
  const held = env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName(`workspace:${CLUB}`)).object.ready();
  const answer = benchBindingAnswer({ workspaceId: CLUB, name: "club", kind: "shared", rules: held.rows.rules("member") });
  answer.binding.capabilities.conditionalCreate = true;
  answer.binding.notesBackfilledAt = 1;
  held.rows.markBackfilled(1);
  held.binding.put({ sealed: await sealBinding(answer, { secret: env.GATEWAY_SECRET, workspaceId: CLUB }), at: Date.now(), epoch: held.binding.get().epoch });
  await workspaceClient(env, "ws_oz").access.flags.put({ flags: [FLAG], at: 5000 });
  const { ctx, settle } = createWorkerCtx();
  const send = async (bearer, path, body) => {
    const response = await worker.fetch(new Request(`https://gw.test/@club${path}`, { method: "POST", headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify(body) }), env, ctx);
    await settle();
    return { status: response.status, text: await response.text() };
  };
  const tool = async (name, called, args) => (await send(tokens[name].ai, "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: called, arguments: args } })).text;
  const write = workspaceClient(env, CLUB).write;
  let at = 2000;
  return {
    tool,
    app: (name, path, body) => send(tokens[name].app, path, body),
    list: async (path, ...grantees) => assert.equal((await write.access({ path, base: "private", grantees, actor: { role: "owner", userId: "u_oz" } })).ok, true),
    /** The person's own object is told the names their session holds on `path`. */
    tell: async (name, path) =>
      await workspaceClient(env, `ws_${name}`).access.reach.put([{ workspaceId: CLUB, slug: "club", kind: "shared", role: "member", groups: [], rowNames: [`#${held.rows.byPath(path).noteId ?? held.rows.byPath(path).id}`], at: (at += 1) }]),
    reads: async (name) => ({
      app: /opens in spring/.test((await send(tokens[name].app, "/files/read", { path: NOTE })).text),
      fetch: /opens in spring/.test(await tool(name, "fetch", { id: NOTE })),
      list: /plan\.md/.test(await tool(name, "list_notes", { prefix: `${PLACE}/` })),
      live: /opens in spring/.test((await send(tokens[name].app, "/collaboration", { path: NOTE })).text),
    }),
  };
}

const EVERY = (value) => ({ app: value, fetch: value, list: value, live: value });

const folderTier = async (w, path) => {
  const etag = /privacy_etag: ([^\\"\s]+)/.exec(await w.tool("oz", "set_folder_visibility", { path, visibility: "private", dry_run: true }))?.[1];
  return await w.tool("oz", "set_folder_visibility", { path, visibility: "private", expected_privacy_etag: etag });
};
const WAYS = {
  "set_visibility": [NOTE, async (w) => assert.match(await w.tool("oz", "set_visibility", { path: NOTE, visibility: "private" }), /to: private/)],
  "set_folder_visibility": [PLACE, async (w) => assert.match(await folderTier(w, PLACE), /folder visibility changed/)],
  "write_note": [NOTE, async (w) => {
    const etag = /etag: ([^\\"\s]+)/.exec(await w.tool("oz", "read_note", { path: NOTE }))?.[1];
    assert.match(await w.tool("oz", "write_note", { path: NOTE, content: "# Plan\n\nzebracorn opens in spring.\n\nMore.\n", visibility: "private", expected_etag: etag }), /visibility: private/);
  }],
  "the app": [NOTE, async (w) => assert.equal((await w.app("oz", "/files/visibility", { path: NOTE, visibility: "private" })).status, 200)],
};

for (const [label, [path, act]] of Object.entries(WAYS)) {
  test(`a private tier reads the same by ${label}`, async () => {
    const w = await world();
    await w.list(path, MEMBERS);
    await w.tell("cy", path);
    assert.deepEqual(await w.reads("cy"), EVERY(true));
    await act(w);
    assert.deepEqual(await w.reads("cy"), EVERY(false));
    assert.deepEqual(await w.reads("oz"), EVERY(true));
  });

  test(`a private tier with a person named reads the same by ${label}`, async () => {
    const w = await world();
    await w.list(path, MEMBERS, user("u_bo"));
    await w.tell("bo", path);
    await act(w);
    assert.deepEqual(await w.reads("bo"), EVERY(true));
  });
}
