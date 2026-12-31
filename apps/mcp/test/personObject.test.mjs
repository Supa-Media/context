// A person's access in their personal workspace's object (src/workspaceStore/personRows.js, personServe.js): the token
// is answered there with its hash alone; a tampered token, another person's token and a revoked or expired connection
// all get the same miss; a removal or revocation holds on the very next request; rows never roll back.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken, accessDigest, checkConnectionRow } from "../src/workspaceStore/access.js";
import { createControlPlane, sha256Hex } from "../src/controlPlane/index.js";
import { tokenIndexClient } from "../src/workspaceStore/tokenIndex.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { callTexStore } from "../src/texStore/wire.js";
import { resolveSession, SessionRefusal } from "../src/session.js";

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

function namespace() {
  const objects = new Map();
  const calls = [];
  const self = {
    calls,
    names: () => [...objects.keys()],
    idFromName: (name) => ({ name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const store = {
          objects: texObjects(sql),
          rows: workspaceRows(sql),
          person: personRows(sql),
          members: workspaceMembers(sql),
          sql,
          indexRefresh: async (hash, pwid) => await tokenIndexClient({ WORKSPACE_STORE: self }, hash).set(pwid),
          // As the object wires it (`workspaceStore.js`): a member change is told to the person's own object.
          reach: (pwid) => ({ call: async (op, body) => await (await callTexStore(self.get({ name: `workspace:${pwid}` }), op, {}, new TextEncoder().encode(JSON.stringify(body)))).json() }),
          log: () => {},
        };
        objects.set(id.name, { fetch: (request) => (calls.push(id.name), serveWorkspaceStore(store, request)) });
      }
      return objects.get(id.name);
    },
  };
  return self;
}

const SECRET = (c) => c.repeat(43);
const FUTURE = Date.now() + 3_600_000;

async function person(env, { pwid, userId, grantId, secret, clientId = "claude-ai", shared = [] }) {
  const token = objectToken("access", pwid, secret);
  const refresh = objectToken("refresh", pwid, secret.replace(/./g, "R"));
  const client = workspaceClient(env, pwid).access;
  await client.pin(userId);
  await client.reach.put([
    { workspaceId: pwid, slug: userId, kind: "personal", role: "owner", groups: [], at: 1 },
    ...shared.map((ws) => ({ workspaceId: ws, slug: `team-${ws}`, kind: "shared", role: "editor", groups: ["leads"], at: 1 })),
    { workspaceId: "pinned1", slug: "context-lc", kind: "shared", role: "member", groups: ["#pin-reader"], pinned: true, at: 1 },
  ]);
  await client.connections.put([
    { grantId, clientId, clientName: "Claude", workspaceId: pwid, scopes: ["context:read", "context:write"], tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(refresh), expiresAt: FUTURE, status: "active", at: 1 },
  ]);
  await client.setHome(ACCESS_HOMES.OBJECT);
  return { token, refresh, client };
}

async function twoPeople() {
  const env = { WORKSPACE_STORE: namespace() };
  const alice = await person(env, { pwid: "pAlice", userId: "uAlice", grantId: "gAlice", secret: SECRET("a"), shared: ["wsShared"] });
  const bob = await person(env, { pwid: "pBob", userId: "uBob", grantId: "gBob", secret: SECRET("b") });
  // The control plane must never be asked about a token that names its object.
  const controlPlane = createControlPlane({ ...env, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) }, {
    fetchImpl: async () => {
      throw new Error("the control plane was asked");
    },
  });
  return { env, alice, bob, controlPlane };
}

test("a token that names its person object resolves there, with no control-plane call, at the grant's own workspace", { skip }, async () => {
  const { alice, controlPlane } = await twoPeople();
  const session = await resolveSession(alice.token, null, controlPlane);
  assert.equal(session.workspaceId, "pAlice");
  assert.equal(session.actorUserId, "uAlice");
  assert.equal(session.grantId, "gAlice");
  assert.deepEqual(session.workspaces.map((entry) => entry.slug), ["ualice", "team-wsshared", "context-lc"]);
  // An AI connection holds the person's names, as the app does (2026-11-03); the pin reader's names for everyone.
  assert.deepEqual([...session.workspaces[1].grantedNames].sort(), ["leads", "ualice"]);
  assert.deepEqual([...(await resolveSession(alice.token, "context-lc", controlPlane)).grantedGroups], ["@#pin-reader"]);
  assert.equal(session.scope, "team");
  const shared = await resolveSession(alice.token, "team-wsshared", controlPlane);
  assert.equal(shared.role, "editor");
});

test("the object session marks the desktop shell connection for hosting, and no other client", { skip }, async () => {
  const { alice, controlPlane } = await twoPeople();
  // The seeded connection is an ordinary AI client (no `machine` mark).
  const other = await resolveSession(alice.token, null, controlPlane);
  assert.equal(other.clientDesktopShell, undefined);

  const token = objectToken("access", "pAlice", SECRET("m"));
  const refresh = objectToken("refresh", "pAlice", SECRET("M"));
  await alice.client.connections.put([
    {
      grantId: "gMac",
      clientId: "mcp_desktop",
      clientName: "Context on Test Mac",
      workspaceId: "pAlice",
      scopes: ["context:write", "context:private"],
      tokenHash: await sha256Hex(token),
      refreshHash: await sha256Hex(refresh),
      expiresAt: FUTURE,
      status: "active",
      machine: true,
      at: 2,
    },
  ]);
  const desktop = await resolveSession(token, null, controlPlane);
  assert.equal(desktop.actorClientId, "mcp_desktop");
  assert.equal(desktop.clientDesktopShell, true);
});

test("a tampered token, another person's id on a real secret, and a refresh token are all the same refusal", { skip }, async () => {
  const { alice, bob, controlPlane } = await twoPeople();
  const refusals = [];
  const tries = [
    alice.token.replace(/a$/, "b"), // secret changed
    alice.token.replace("pAlice", "pBob"), // Alice's secret sent to Bob's object
    bob.token.replace("pBob", "pAlice"), // Bob's secret sent to Alice's object
    alice.token.replace("pAlice", "pNobody"), // an object nobody owns
    alice.refresh, // a refresh token presented as an access token
  ];
  for (const token of tries) {
    const error = await resolveSession(token, null, controlPlane).catch((caught) => caught);
    assert.ok(error instanceof SessionRefusal, token);
    refusals.push([error.status, error.code, error.description]);
  }
  assert.equal(new Set(refusals.map((entry) => JSON.stringify(entry))).size, 1, "one voice for every miss");
  assert.equal(refusals[0][0], 401);
});

test("one person's object never answers for another's connection, and its rows stay its own", { skip }, async () => {
  const { env, alice, bob } = await twoPeople();
  assert.equal(await alice.client.session(await sha256Hex(bob.token)), null);
  // A call naming Bob's personal workspace never lands in Alice's object.
  const aliceObject = env.WORKSPACE_STORE.get({ name: "workspace:pAlice" });
  const response = await aliceObject.fetch(
    new Request("https://tex.invalid/person.reach.list", {
      method: "POST",
      headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "person.reach.list" })) },
      body: JSON.stringify({ personalWorkspaceId: "pBob", workspaceId: "pBob" }),
    }),
  );
  assert.equal(response.status, 422);
  // Pinned to one account: naming another is refused.
  await assert.rejects(() => alice.client.pin("uBob"));
  const listed = await alice.client.connections.list();
  assert.equal(listed.rows.length, 1);
  assert.equal(listed.rows[0].tokenHash, undefined, "a listing never carries a hash");
});

test("revoking a connection refuses its token on the very next request", { skip }, async () => {
  const { alice, controlPlane } = await twoPeople();
  await resolveSession(alice.token, null, controlPlane);
  await alice.client.connections.revoke("gAlice", 5);
  await assert.rejects(() => resolveSession(alice.token, null, controlPlane), SessionRefusal);
  // A late copy of the row from before the revocation cannot bring it back.
  const listed = await alice.client.connections.list();
  assert.equal(listed.rows[0].status, "revoked");
});

test("removing a person from a workspace drops it from their very next session; an older write never brings it back", { skip }, async () => {
  const { alice, controlPlane } = await twoPeople();
  assert.equal((await resolveSession(alice.token, "team-wsshared", controlPlane)).role, "editor");
  await alice.client.reach.remove(["workspace:wsShared"], 10);
  await assert.rejects(() => resolveSession(alice.token, "team-wsshared", controlPlane), (error) => error instanceof SessionRefusal && error.status === 403);
  await alice.client.reach.put([{ workspaceId: "wsShared", slug: "team-wsshared", kind: "shared", role: "editor", groups: [], at: 9 }]);
  await assert.rejects(() => resolveSession(alice.token, "team-wsshared", controlPlane), SessionRefusal);
  // Losing the workspace the connection was made at ends the connection, as the control plane's membership rule does.
  await alice.client.reach.remove(["workspace:pAlice"], 11);
  await assert.rejects(() => resolveSession(alice.token, null, controlPlane), SessionRefusal);
});

test("an expired connection, or a person not switched yet, answers nothing", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { client, token } = await person(env, { pwid: "pC", userId: "uC", grantId: "gC", secret: SECRET("c") });
  const hash = await sha256Hex(token);
  assert.ok(await client.session(hash));
  await client.setHome(ACCESS_HOMES.CONVEX);
  assert.equal(await client.session(hash), null);
  await client.setHome(ACCESS_HOMES.OBJECT);
  const row = (await client.connections.list()).rows[0];
  await client.connections.put([{ ...row, tokenHash: hash, refreshHash: "f".repeat(64), expiresAt: Date.now() - 1, at: 20 }]);
  assert.equal(await client.session(hash), null);
});

test("a refresh spends its token; presenting the spent one again revokes the whole grant", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { client, refresh } = await person(env, { pwid: "pD", userId: "uD", grantId: "gD", secret: SECRET("d") });
  const next = { tokenHash: "1".repeat(64), refreshHash: "2".repeat(64), expiresAt: FUTURE };
  const rotated = await client.connections.rotate({ refreshHash: await sha256Hex(refresh), clientId: "claude-ai", next, at: 30 });
  assert.equal(rotated.grantId, "gD");
  assert.equal("previousRefreshHash" in rotated, false);
  const listed = (await client.connections.list()).rows[0];
  assert.equal("previousRefreshHash" in listed, false);
  const expected = checkConnectionRow({ ...listed, ...next, previousRefreshHash: await sha256Hex(refresh) });
  assert.deepEqual(await client.connections.digest(), await accessDigest("connections", [expected]));
  assert.ok(await client.session("1".repeat(64)));
  assert.equal(await client.connections.rotate({ refreshHash: await sha256Hex(refresh), clientId: "claude-ai", next: { ...next, tokenHash: "3".repeat(64) }, at: 31 }), null);
  assert.equal(await client.session("1".repeat(64)), null, "the live token died with the grant");
});

test("a texting client's connection is never held here; its checks stay with the control plane", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  await assert.rejects(() => person(env, { pwid: "pE", userId: "uE", grantId: "gE", secret: SECRET("e"), clientId: "context_texts" }));
});

test("a scheduled turn's connection outlives a full copy that leaves it out, and is no difference from that copy", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { client, token, refresh } = await person(env, { pwid: "pS", userId: "uS", grantId: "gS", secret: SECRET("s") });
  const listed = (await client.connections.list()).rows[0];
  const copy = [{ ...listed, tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(refresh) }];
  await client.connections.put(copy);
  const before = await client.connections.digest();
  await client.connections.put([{ ...copy[0], grantId: "gJob", clientId: "context_routines", tokenHash: "4".repeat(64), refreshHash: "5".repeat(64), previousRefreshHash: null }]);
  const held = await client.connections.digest();
  assert.equal(held.count, before.count + 1);
  assert.deepEqual(held.copied, before);
  await client.connections.snapshot({ epoch: "e1", rows: copy, last: true, mode: "replace" });
  assert.equal((await client.session("4".repeat(64)))?.grantId, "gJob", "a copy that never lists it does not end it");
  await client.connections.snapshot({ epoch: "e2", rows: [], last: true, mode: "replace" });
  assert.deepEqual((await client.connections.list()).rows.map((row) => row.grantId), ["gJob"], "any other the copy leaves out is ended");
});

test("rows keep the newest writer's clock, and the digest sees the live rows only", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { client } = await person(env, { pwid: "pF", userId: "uF", grantId: "gF", secret: SECRET("f"), shared: ["w1", "w2"] });
  const before = await client.reach.digest();
  assert.equal(before.count, 4);
  await client.reach.put([{ workspaceId: "w1", slug: "team-w1", kind: "shared", role: "member", groups: [], at: 0 }]);
  assert.deepEqual(await client.reach.digest(), before, "an older write is ignored");
  await client.reach.snapshot({ epoch: "e1", rows: [{ workspaceId: "pF", slug: "uf", kind: "personal", role: "owner", groups: [], at: 2 }], last: true, mode: "replace" });
  const after = await client.reach.list();
  assert.deepEqual(after.rows.map((row) => row.workspaceId), ["pF"]);
});

test("an old refresh token finds its person object through the index the person object wrote", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { client } = await person(env, { pwid: "pG", userId: "uG", grantId: "gG", secret: SECRET("g") });
  const legacy = await sha256Hex(`crt_${"9".repeat(43)}`);
  const row = (await client.connections.list()).rows[0];
  await client.connections.put([{ ...row, tokenHash: null, refreshHash: legacy, previousRefreshHash: "8".repeat(64), at: 40 }]);
  assert.equal(await tokenIndexClient(env, legacy).get(), "pG");
  assert.equal(await tokenIndexClient(env, "8".repeat(64)).get(), "pG");
  assert.equal(await tokenIndexClient(env, "7".repeat(64)).get(), null, "an unknown token names nobody");
  // Set once: the index never moves to another person.
  await assert.rejects(() => tokenIndexClient(env, legacy).set("pOther"));
  assert.ok(env.WORKSPACE_STORE.names().includes(`token:${legacy}`));
});

// Sabotage, confirmed to fail here: index the app's own connection again; index no connection in a mixed put.
test("the app's own connection is kept with no index, for nobody holds its refresh token", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { client } = await person(env, { pwid: "pH", userId: "uH", grantId: "gH", secret: SECRET("h") });
  const row = (await client.connections.list()).rows[0];
  const app = { ...row, grantId: "gApp", clientId: "context_console", tokenHash: "a".repeat(64), refreshHash: "b".repeat(64), previousRefreshHash: null, at: 41 };
  const night = { ...row, grantId: "gNight", clientId: "context_dreams", tokenHash: "1".repeat(64), refreshHash: "2".repeat(64), previousRefreshHash: null, at: 41 };
  const other = { ...row, grantId: "gOther", tokenHash: "c".repeat(64), refreshHash: "d".repeat(64), previousRefreshHash: null, at: 41 };
  const before = new Set(env.WORKSPACE_STORE.names());
  await client.connections.put([app, night, other]);
  assert.deepEqual(env.WORKSPACE_STORE.names().filter((name) => !before.has(name)), [`token:${"d".repeat(64)}`], "one object, for the connection that can be refreshed");
  assert.equal((await client.session("a".repeat(64))).grantId, "gApp", "the app's token opens its session all the same");
});

test("the app's own client and every AI connection carry the names the person answers to; Context's own background clients only the pin's", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { client, token } = await person(env, { pwid: "pH", userId: "uH", grantId: "gH", secret: SECRET("h"), clientId: "context_console", shared: ["wsH"] });
  const session = await client.session(await sha256Hex(token));
  const shared = session.workspaces.find((entry) => entry.workspaceId === "wsH");
  assert.deepEqual(shared.grantedNames, ["leads", "uh"]);
  assert.deepEqual(session.workspaces.find((entry) => entry.slug === "context-lc").grantedNames, ["#pin-reader"]);
  const claude = await person(env, { pwid: "pHc", userId: "uHc", grantId: "gHc", secret: SECRET("c"), shared: ["wsHc"] });
  const claudeSession = await claude.client.session(await sha256Hex(claude.token));
  assert.deepEqual(claudeSession.workspaces.find((entry) => entry.workspaceId === "wsHc").grantedNames, ["leads", "uhc"]);
  const cards = await person(env, { pwid: "pHk", userId: "uHk", grantId: "gHk", secret: SECRET("k"), clientId: "context_cards", shared: ["wsHk"] });
  const cardsSession = await cards.client.session(await sha256Hex(cards.token));
  assert.deepEqual(cardsSession.workspaces.find((entry) => entry.workspaceId === "wsHk").grantedNames ?? [], []);
  assert.deepEqual(cardsSession.workspaces.find((entry) => entry.slug === "context-lc").grantedNames, ["#pin-reader"]);
});

test("the app's own client and every AI connection hold the names its grants on rows give it; Context's own background clients do not", { skip }, async () => {
  // 2026-11-02: the person object's session gave the app only its groups, so a Tex chat's sealed home, named to the
  // person by a grant on its row, opened to nobody once access moved into the objects.
  const env = { WORKSPACE_STORE: namespace() };
  const rowNames = ["#home1234abcd", "#home1234abcd!edit"];
  const app = await person(env, { pwid: "pR", userId: "uR", grantId: "gR", secret: SECRET("r"), clientId: "context_console", shared: ["wsR"] });
  const reach = await app.client.reach.list({});
  const rows = (reach.rows ?? reach).map((row) => (row.workspaceId === "wsR" ? { ...row, rowNames, at: 2 } : row));
  await app.client.reach.put(rows);
  const session = await app.client.session(await sha256Hex(app.token));
  assert.deepEqual(session.workspaces.find((entry) => entry.workspaceId === "wsR").grantedNames, ["leads", ...rowNames, "ur"]);
  const resolved = await resolveSession(app.token, "team-wsr", createControlPlane({ ...env, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) }, {
    fetchImpl: async () => {
      throw new Error("the control plane was asked");
    },
  }));
  for (const name of rowNames) assert.ok(resolved.grantedGroups.has(`@${name}`), name);

  // Dev, 2026-11-03: a member's Claude saw each sealed Tex chat home as empty, and every note shared to them by name.
  const claude = await person(env, { pwid: "pS", userId: "uS", grantId: "gS", secret: SECRET("s"), shared: ["wsS"] });
  const claudeRows = ((await claude.client.reach.list({})).rows ?? []).map((row) => (row.workspaceId === "wsS" ? { ...row, rowNames, at: 2 } : row));
  await claude.client.reach.put(claudeRows);
  const claudeSession = await claude.client.session(await sha256Hex(claude.token));
  assert.deepEqual(claudeSession.workspaces.find((entry) => entry.workspaceId === "wsS").grantedNames, ["leads", ...rowNames, "us"]);

  const other = await person(env, { pwid: "pT", userId: "uT", grantId: "gT", secret: SECRET("t"), clientId: "context_cards", shared: ["wsT"] });
  const otherRows = ((await other.client.reach.list({})).rows ?? []).map((row) => (row.workspaceId === "wsT" ? { ...row, rowNames, at: 2 } : row));
  await other.client.reach.put(otherRows);
  const otherSession = await other.client.session(await sha256Hex(other.token));
  assert.deepEqual(otherSession.workspaces.find((entry) => entry.workspaceId === "wsT").grantedNames ?? [], []);
});

test("a reach row's row names are row names, and no more than the cap", { skip }, async () => {
  const { checkReachRow, MAX_ROW_NAMES } = await import("../src/workspaceStore/access.js");
  const base = { workspaceId: "ws1", slug: "team", kind: "shared", role: "member", groups: [], at: 1 };
  assert.deepEqual(checkReachRow({ ...base, rowNames: ["#abcdefgh", "#abcdefgh!edit"] }).rowNames, ["#abcdefgh", "#abcdefgh!edit"]);
  assert.equal("rowNames" in checkReachRow(base), false);
  assert.throws(() => checkReachRow({ ...base, rowNames: ["leads"] }));
  assert.throws(() => checkReachRow({ ...base, rowNames: ["#abcdefgh!owner"] }));
  assert.throws(() => checkReachRow({ ...base, rowNames: Array.from({ length: MAX_ROW_NAMES + 1 }, (_, i) => `#row${String(i).padStart(8, "0")}`) }));
});

test("while dual, the object holds the copy and answers no session", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { client, token } = await person(env, { pwid: "pI", userId: "uI", grantId: "gI", secret: SECRET("i") });
  await client.setHome(ACCESS_HOMES.DUAL);
  assert.equal(await client.session(await sha256Hex(token)), null);
  assert.equal((await client.state()).home, "dual");
});

test("a member added or removed in the workspace object reaches the person's next session, through their own object", { skip }, async () => {
  const env = { WORKSPACE_STORE: namespace() };
  const { token } = await person(env, { pwid: "pJ", userId: "uJ", grantId: "gJ", secret: SECRET("j") });
  const controlPlane = createControlPlane({ ...env, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) }, {
    fetchImpl: async () => {
      throw new Error("the control plane was asked");
    },
  });
  const team = workspaceClient(env, "wsTeam");
  await team.members.put([{ userId: "uJ", personalWorkspaceId: "pJ", role: "member", groups: ["crew"], at: 50 }], { workspace: { slug: "team", kind: "shared" } });
  assert.equal((await resolveSession(token, "team", controlPlane)).role, "member");
  await team.members.remove(["uJ"], 60);
  await assert.rejects(() => resolveSession(token, "team", controlPlane), (error) => error instanceof SessionRefusal && error.status === 403);
});
