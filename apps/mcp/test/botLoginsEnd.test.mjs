/**
 * Bot logins whose connection has ended (`src/workspaceStore/botLogins.js`, SUPA-292): they are taken off, so the
 * limit is only ever reached by bots that can still sign in, and an owner can read the count and nothing else. The
 * real gateway over real workspace and person objects. Invented people and bots only.
 *
 * ## Sabotage record
 *
 * Treating any connection past its time as ended failed "a live bot keeps its login". Clearing a connection nobody
 * answered for while one member's object was silent failed "nothing is guessed". Dropping the object's own owner check
 * failed "a member of another workspace". Not clearing on a full table failed "the 201st".
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { actWorld } from "./mailActWorld.mjs";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { MAX_BOUND } from "../src/workspaceStore/mailBots.js";
import { RETRY_MS } from "../src/workspaceStore/botLogins.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
const hash = (text) => sha256Hex(text);
const AI = "some_ai_client";

/** A connection of `who`'s, made at the team workspace. */
async function connect(env, who, grantId, { clientId = AI, expiresAt = Date.now() + 3_600_000, status = "active", at = 1 } = {}) {
  const row = { grantId, clientId, clientName: "App", workspaceId: "wTeam", scopes: ["context:read", "context:write"], tokenHash: await hash(`${grantId}a`), refreshHash: await hash(`${grantId}r`), expiresAt, status, at };
  await workspaceClient(env, `p${who}`).access.connections.put([row]);
  return row;
}
const bindAs = (world, grantId, bot) => workspaceClient(world.env, "wTeam").mail.bind({ grantId, bot, name: bot });
const heldBy = (world, grantId) => world.team.mailBots.of(grantId).map((each) => each.bot);

/** Every login the workspace can hold, each on a live connection of Nora's. */
async function full(world) {
  for (let n = 0; n < MAX_BOUND; n += 1) {
    await connect(world.env, "nora", `gFull${n}`);
    assert.equal((await bindAs(world, `gFull${n}`, "atlas")).ok, true);
  }
}

test("the 201st bot login is refused while every connection is live, and works once one is revoked", async () => {
  const world = await actWorld();
  await full(world);
  await connect(world.env, "nora", "gNew");
  assert.match((await bindAs(world, "gNew", "atlas")).error, /too many bot logins/);
  await workspaceClient(world.env, "pnora").access.connections.revoke("gFull7", Date.now());
  await settled();
  assert.equal(world.team.mailBots.count(), MAX_BOUND - 1);
  assert.equal((await bindAs(world, "gNew", "atlas")).ok, true);
  assert.deepEqual(heldBy(world, "gNew"), ["atlas"]);
  assert.deepEqual(heldBy(world, "gFull7"), []);
});

test("the 201st works too when the workspace never heard of the revocation: a full table is cleared first", async () => {
  const world = await actWorld();
  await full(world);
  const nora = world.env.WORKSPACE_STORE.get({ name: "workspace:pnora" }).ready();
  nora.person.onRevoked(null);
  nora.person.revoke("gFull7", Date.now());
  await settled();
  assert.equal(world.team.mailBots.count(), MAX_BOUND);
  await connect(world.env, "nora", "gNew");
  assert.equal((await bindAs(world, "gNew", "atlas")).ok, true);
  assert.equal(world.team.mailBots.count(), MAX_BOUND);
  assert.deepEqual(heldBy(world, "gFull7"), []);
});

test("a revocation through any door takes the login off, and only that connection's", async () => {
  const world = await actWorld();
  const access = workspaceClient(world.env, "pkim").access;
  const rows = {};
  for (const id of ["gRevoke", "gUnplug", "gCopied", "gReplay", "gStays"]) {
    rows[id] = await connect(world.env, "kim", id);
    await bindAs(world, id, "birch");
  }
  await access.connections.revoke("gRevoke", Date.now());
  assert.equal((await access.connections.revokeToken({ tokenHash: rows.gUnplug.refreshHash, clientId: AI, at: Date.now() })).revoked, true);
  await access.connections.put([{ ...rows.gCopied, status: "revoked", at: Date.now() }]);
  // A refresh token shown twice leaked, and its connection is revoked.
  const next = { tokenHash: await hash("n1"), refreshHash: await hash("n2"), expiresAt: Date.now() + 3_600_000 };
  await access.connections.rotate({ refreshHash: rows.gReplay.refreshHash, clientId: AI, next, at: Date.now() });
  await settled();
  assert.deepEqual(heldBy(world, "gReplay"), ["birch"], "a refresh ends nothing");
  await access.connections.rotate({ refreshHash: rows.gReplay.refreshHash, clientId: AI, next, at: Date.now() });
  await settled();
  for (const id of ["gRevoke", "gUnplug", "gCopied", "gReplay"]) assert.deepEqual(heldBy(world, id), [], id);
  assert.deepEqual(heldBy(world, "gStays"), ["birch"]);
});

test("the first clearing takes off what was left behind, and a live bot keeps its login", async () => {
  const world = await actWorld();
  const past = Date.now() - 1_000;
  await connect(world.env, "nora", "gLive");
  // An AI client's access token past its time is refreshed on its next call: not an ended connection.
  await connect(world.env, "nora", "gIdle", { expiresAt: past });
  await connect(world.env, "nora", "gRunOver", { clientId: "context_bot_runner_atlas", expiresAt: past });
  await connect(world.env, "nora", "gRunning", { clientId: "context_bot_runner_birch" });
  await connect(world.env, "nora", "gRevoked", { status: "revoked" });
  for (const id of ["gLive", "gIdle", "gRunOver", "gRunning", "gRevoked", "gGone"]) await bindAs(world, id, "atlas");
  assert.ok(world.team.botLogins.wake() <= Date.now(), "the first clearing is due as soon as a login is held");
  world.team.due.touch("botlogins");
  // Asked as of a second from now: "due now" is read off the clock again inside, so a millisecond ticking over between
  // the two reads made it look not yet due.
  assert.equal(world.team.due.isDue("botlogins", Date.now() + 1_000), true);
  const { before, after, silent } = await world.team.botLogins.clear();
  assert.deepEqual({ before, after, silent }, { before: 6, after: 3, silent: 0 });
  for (const id of ["gLive", "gIdle", "gRunning"]) assert.deepEqual(heldBy(world, id), ["atlas"], id);
  for (const id of ["gRunOver", "gRevoked", "gGone"]) assert.deepEqual(heldBy(world, id), [], id);
  assert.ok(world.team.botLogins.wake() > Date.now() + 23 * 3_600_000, "then once a day");
});

test("nothing is guessed: with a member's object silent, or not yet deciding, only a connection known to be over goes", async () => {
  const world = await actWorld();
  await connect(world.env, "nora", "gRevoked", { status: "revoked" });
  for (const id of ["gRevoked", "gUnknown"]) await bindAs(world, id, "atlas");
  const reach = world.team.reach;
  world.team.reach = (who) => (who === "pkim" ? { call: async () => { throw new Error("reset"); } } : reach(who));
  const first = await world.team.botLogins.clear();
  assert.deepEqual([first.after, first.silent], [1, 1]);
  assert.deepEqual(heldBy(world, "gUnknown"), ["atlas"]);
  assert.equal(world.team.botLogins.wake(), first.at + RETRY_MS, "asked again within the hour");
  world.team.reach = reach;
  await workspaceClient(world.env, "pkim").access.setHome(ACCESS_HOMES.CONVEX);
  assert.deepEqual([(await world.team.botLogins.clear()).after, heldBy(world, "gUnknown")], [1, ["atlas"]]);
  await workspaceClient(world.env, "pkim").access.setHome(ACCESS_HOMES.OBJECT);
  assert.equal((await world.team.botLogins.clear()).after, 0);
});

test("a connection that binds again while the members are asked keeps its login", async () => {
  const world = await actWorld();
  await connect(world.env, "nora", "gRun", { clientId: "context_bot_runner_atlas", expiresAt: Date.now() - 1_000 });
  await bindAs(world, "gRun", "atlas");
  const reach = world.team.reach;
  world.team.reach = (who) => ({
    call: async (op, body) => {
      const answer = await reach(who).call(op, body);
      if (who === "pnora") {
        await settled();
        await connect(world.env, "nora", "gRun", { clientId: "context_bot_runner_atlas", at: 2 });
        await bindAs(world, "gRun", "atlas");
      }
      return answer;
    },
  });
  await world.team.botLogins.clear();
  assert.deepEqual(heldBy(world, "gRun"), ["atlas"]);
});

test("an owner reads the count, and no name or id with it", async () => {
  const world = await actWorld();
  await bindAs(world, "gkimAi", "atlas");
  await bindAs(world, "gGone", "birch");
  const first = await world.tool("noraAi", "manage", { action: "area", args: { bot_logins: true } });
  assert.equal(first.isError, false, first.text);
  assert.match(first.text, /2 of 200 bot logins are in use/);
  await world.team.botLogins.clear();
  const then = await world.tool("noraAi", "manage", { action: "area", args: { bot_logins: true } });
  assert.match(then.text, /1 of 200 bot logins are in use\. .* went from 2 to 1\./);
  for (const { text } of [first, then]) assert.doesNotMatch(text, /atlas|birch|gkimAi|gGone|unora|ukim/i);
});

test("nobody else reads it: not an editor, not a reader, not a member of another workspace, owner there or not", async () => {
  const world = await actWorld();
  const { env } = world;
  await bindAs(world, "gnoraAi", "atlas");
  // Omar owns a workspace of his own and is not in the team.
  const omar = workspaceClient(env, "pomar").access;
  const own = await world.openWorkspace("pomar", "omar", "personal");
  own.members.put("members", [{ userId: "uomar", personalWorkspaceId: "pomar", role: "owner", groups: [], at: 1 }]);
  await omar.pin("uomar");
  await omar.reach.put([{ workspaceId: "pomar", slug: "omar", kind: "personal", role: "owner", groups: [], at: 1 }]);
  const token = objectToken("access", "pomar", "omar".padEnd(43, "a"));
  await omar.connections.put([{ grantId: "gomar", clientId: AI, clientName: "App", workspaceId: "pomar", scopes: ["context:read", "context:write", "context:private"], tokenHash: await hash(token), refreshHash: await hash(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 }]);
  await omar.setHome(ACCESS_HOMES.OBJECT);
  world.tokens.omar = token;

  for (const who of ["kimAi", "leeAi", "omar"]) {
    const answer = await world.tool(who, "manage", { action: "area", args: { bot_logins: true }, context: "@team" });
    assert.equal(answer.isError, true, `${who}: ${answer.text}`);
    assert.doesNotMatch(answer.text, /of 200/, who);

  }
  // What Omar may read is their own workspace's count, which says nothing of the team's.
  const theirs = await world.tool("omar", "manage", { action: "area", args: { bot_logins: true } });
  assert.match(theirs.text, /0 of 200/);
  // And past the gateway's own check, the object refuses whoever is not its owner, whatever scope is claimed for them.
  const { logins } = workspaceClient(env, "wTeam").mail;
  for (const userId of ["uomar", "ukim", "ulee", null]) assert.deepEqual(await logins({ scope: "private", groups: [], audience: "member", userId }), { served: true, ok: false, reason: "owner" });
  assert.equal((await logins({ scope: "team", groups: [], audience: "member", userId: "unora" })).ok, false);
  assert.equal((await logins({ scope: "private", groups: [], audience: "guest", userId: "unora" })).ok, false);
  assert.equal((await logins({ scope: "private", groups: [], audience: "member", userId: "unora" })).logins, 1);
});
