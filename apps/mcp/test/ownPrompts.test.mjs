/**
 * `GET /approvals?own=1` (`src/http/approvals.js`, SUPA-292): what waits for the person in their own workspace, read on
 * the token of whichever workspace they are looking at, for Agent Mail's Asks. Through the gateway's own door, with one
 * bucket for each workspace.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. the client check in `handleApprovals` dropped → "no AI client is told of a prompt, or how many there are";
 *  2. another person's id given to either read in `ownPrompts` → "the person's own prompts come beside ...";
 *  3. `role === "owner"` dropped from the entry it opens → "a personal workspace shared with them is never read";
 *  4. every chat asked for, not `chat: null` → "what Tex asked in a group chat is not named";
 *  5. `askedByText` not asked in the POST → "Tex's ask is named and still not answered here";
 *  6. the race against `OWN_WAIT_MS` dropped → "an own workspace that hangs or throws holds nothing up";
 *  7. `alsoHeld` opening an id the session does not reach, or reading without the person's id → "every other workspace
 *     named is read on the one token ...".
 */

import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { handleApprovals, OWN_WAIT_MS } from "../src/http/approvals.js";
import { createPending, listPending, rearmForText } from "../src/tools/approvals.js";
import { call, createEgressWorld, request, TOKEN_MCP, TOKEN_CONSOLE, TOKEN_TEXTS } from "./agentEgressFixtures.mjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { actWorld } from "./mailActWorld.mjs";

const TEAM_CONSOLE = `cat_egress_team_console_${"0".repeat(16)}`;
const OTHER_CONSOLE = `cat_egress_other_team_${"0".repeat(18)}`;
const TEAM_MCP = `cat_egress_team_mcp_${"0".repeat(20)}`;
const GROUP = "group-chat-1";
const SECRET = "tell orla the ramp is late";

/** A held call as the gate raises one, in `store`. */
const hold = (store, { userId = "user_egress", to, client = "Claude Desktop", ...more }) =>
  createPending(store, { name: "send_email", args: { to, text: SECRET }, actor: { userId, clientId: "client", client }, ...more });

/** The person's own workspace and a shared one, with consoles that show the shared one. */
async function world() {
  const w = await createEgressWorld();
  const own = createMemoryStore();
  const grant = (accessToken, clientId, userId, alsoMemberOf = []) =>
    w.controlPlane.addGrant({ accessToken, workspaceId: "ws_egress_team", role: "editor", scopes: ["context:read", "context:write", "context:private"], clientId, userId, alsoMemberOf });
  await grant(TEAM_CONSOLE, "context_console", "user_egress", [{ workspaceId: "ws_egress", role: "owner" }]);
  await grant(TEAM_MCP, "mcp_client_team", "user_egress", [{ workspaceId: "ws_egress", role: "owner" }]);
  await grant(OTHER_CONSOLE, "context_console", "user_someone_else", [{ workspaceId: "ws_egress", role: "editor" }]);
  const mine = await hold(own, { to: "orla@example.com" });
  const theirs = await hold(own, { to: "bram@example.com", userId: "user_someone_else" });
  const chat = await hold(own, { to: "wren@example.com", client: "Tex", texting: true });
  const group = await hold(own, { to: "pip@example.com", client: "Tex", texting: true });
  // Armed in a group chat, as `armForText` arms one, which would also drop the ask before it.
  const armed = (await listPending(own, { userId: "user_egress" })).find(({ record }) => record.id === group.id);
  await rearmForText(own, armed, true, Date.now(), GROUP, null);
  for (const [key, held] of own._dump()) w.bucket.set(key, { body: held.text, etag: `h-${key.length}-${w.bucket.size}` });
  const list = (token, query = "?own=1") => request(w.env, token, `/approvals${query}`, undefined, "GET");
  return { ...w, mine, theirs, chat, group, list };
}
const inWorld = (name, run) =>
  test(name, async () => {
    const w = await world();
    try {
      await run(w);
    } finally {
      w.restore();
    }
  });

inWorld("the person's own prompts come beside the shared workspace's, and only when asked for", async ({ list, mine, chat }) => {
  const read = await list(TEAM_CONSOLE);
  assert.equal(read.status, 200, JSON.stringify(read));
  assert.deepEqual(read.body.approvals, [], "the shared workspace holds none of them");
  assert.equal(read.body.own.here, false);
  assert.deepEqual(read.body.own.approvals.map((each) => each.id), [mine.id]);
  assert.deepEqual(read.body.own.texts.map((each) => [each.id, each.tool]), [[chat.id, "send_email"]]);
  assert.deepEqual((await list(TEAM_CONSOLE, "")).body, { approvals: [] }, "no one who did not ask is told");
});

inWorld("showing their own workspace, its list has them, and they are not said twice", async ({ list, mine, chat }) => {
  const { body } = await list(TOKEN_CONSOLE);
  assert.deepEqual(body.approvals.map((each) => each.id), [mine.id]);
  assert.equal(body.own.here, true);
  assert.deepEqual(body.own.approvals, []);
  assert.deepEqual(body.own.texts.map((each) => each.id), [chat.id]);
});

inWorld("another person sees none of them, here or in their own", async ({ list, mine, chat }) => {
  const { status, body } = await list(OTHER_CONSOLE);
  assert.equal(status, 200);
  const said = JSON.stringify(body);
  for (const secret of [mine.id, chat.id, "orla", "wren", SECRET]) assert.equal(said.includes(secret), false, secret);
  assert.deepEqual(body, { approvals: [], own: { here: false, approvals: [], texts: [] } });
});

inWorld("no AI client is told of a prompt, or how many there are", async ({ env, list, mine, chat }) => {
  for (const token of [TOKEN_MCP, TEAM_MCP, TOKEN_TEXTS]) {
    const read = await list(token);
    assert.equal(read.status, 403);
    assert.deepEqual(Object.keys(read.body).sort(), ["error", "error_description"]);
    assert.equal((await request(env, token, "/approvals", { id: mine.id, action: "approve" })).status, 403);
  }
  // What a bot reads its asks with says nothing of them, in either workspace.
  for (const context of ["@egress-team", "@egress"]) {
    const asks = JSON.stringify(await call(env, TEAM_MCP, "manage", { of: "mail", action: "asks", context }));
    for (const secret of [mine.id, chat.id, "orla", "wren", SECRET, "prompt"]) assert.equal(asks.includes(secret), false, `${context}: ${secret}`);
  }
});

inWorld("Tex's ask is named and still not answered here", async ({ env, chat, pending }) => {
  const before = pending().length;
  for (const token of [TOKEN_CONSOLE, TEAM_CONSOLE]) for (const action of ["approve", "deny"]) assert.equal((await request(env, token, "/approvals", { id: chat.id, action })).status, 404);
  assert.equal(pending().length, before);
});

inWorld("a prompt is settled only through the workspace that holds it", async ({ env, mine, pending }) => {
  const before = pending().length;
  assert.equal((await request(env, TEAM_CONSOLE, "/approvals", { id: mine.id, action: "approve" })).status, 404);
  assert.equal(pending().length, before);
  assert.equal((await request(env, TOKEN_CONSOLE, "/approvals", { id: mine.id, action: "deny" })).body.status, "denied");
  assert.equal(pending().length, before - 1);
});

inWorld("what Tex asked in a group chat is not named", async ({ list, group }) => {
  for (const token of [TOKEN_CONSOLE, TEAM_CONSOLE]) assert.equal(JSON.stringify((await list(token)).body).includes(group.id), false);
});

inWorld("every other workspace named is read on the one token, for this person only", async ({ list, mine, chat, group }) => {
  const read = await list(TEAM_CONSOLE, "?also=ws_egress&also=ws_egress&also=ws_egress_team&also=ws_not_theirs");
  assert.equal(read.status, 200, JSON.stringify(read));
  assert.deepEqual(read.body.also.map(({ workspace, approvals }) => [workspace, approvals && approvals.map((each) => each.id)]), [["ws_egress", [mine.id]], ["ws_not_theirs", null]]);
  for (const id of [chat.id, group.id]) assert.equal(JSON.stringify(read.body).includes(id), false, "Tex's own asks are not said here");
  const other = await list(OTHER_CONSOLE, "?also=ws_egress");
  assert.equal(JSON.stringify(other.body).includes(mine.id), false, "another member of it sees none of theirs");
  assert.equal((await list(TEAM_MCP, "?also=ws_egress")).status, 403);
});

const SESSION = { actorClientId: "context_console", actorUserId: "u1", scope: "private", workspaceId: "w1", workspaceKind: "shared" };
/** The route alone, over a shared store and whatever opens the person's own. */
async function route(openContext, workspaces, query = "?own=1") {
  const store = Object.assign(createMemoryStore(), { openContext });
  const shared = await hold(store, { userId: "u1", to: "bram@example.com" });
  const response = await handleApprovals(new Request(`https://mcp.context.test/approvals${query}`), store, { ...SESSION, workspaces });
  return { shared, body: await response.json() };
}
const OWN = [{ workspaceId: "w1", slug: "harbor", kind: "shared", role: "editor" }, { workspaceId: "w2", slug: "ada", kind: "personal", role: "owner" }];

test("an own workspace that hangs or throws holds nothing up", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let opened = 0;
    const hung = route(() => ((opened += 1), new Promise(() => {})), OWN);
    while (opened === 0) await new Promise(setImmediate);
    mock.timers.tick(OWN_WAIT_MS);
    const { shared, body } = await hung;
    assert.deepEqual([body.approvals.map((each) => each.id), body.own], [[shared.id], null]);
  } finally {
    mock.timers.reset();
  }
  const threw = await route(async () => { throw new Error("no such bucket"); }, OWN);
  assert.deepEqual([threw.body.approvals.map((each) => each.id), threw.body.own], [[threw.shared.id], null]);
});

test("a workspace the session does not reach is never opened, and one that throws holds nothing up", async () => {
  const opened = [];
  const { shared, body } = await route(async (name) => { opened.push(name); throw new Error("no such bucket"); }, OWN, "?also=w2&also=w9");
  assert.deepEqual(opened, ["@ada"]);
  assert.deepEqual([body.approvals.map((each) => each.id), body.also], [[shared.id], [{ workspace: "w2", approvals: null }, { workspace: "w9", approvals: null }]]);
});

test("a personal workspace shared with them is never read", async () => {
  const opened = [];
  const { body } = await route(async (name) => (opened.push(name), { store: createMemoryStore() }), [OWN[0], { ...OWN[1], role: "editor" }]);
  assert.deepEqual([opened, body.own], [[], { here: false, approvals: [], texts: [] }]);
});

test("no person, bot or rule can close one from the Asks list: it is not an ask", async () => {
  const store = createMemoryStore();
  const { id } = await hold(store, { userId: "unora", to: "orla@example.com" });
  const [key] = store._dump().keys();
  const w = await actWorld();
  for (const ask of [id, `ob-${id}`, `wait-${id}`, key]) {
    const person = await w.act("nora", { closeAsks: { asks: [ask], reason: "Not needed" } });
    const bot = await w.closeAs("nora", "birch", { asks: [ask], reason: "Not needed", acting: { power: "obligations" } });
    const rule = await w.closeAs("nora", "birch", { asks: [ask], reason: "By rule", acting: { rule: "rules/spend.md", ruleName: "Spend" } });
    for (const answer of [person, bot]) assert.deepEqual(answer.results.map((each) => each.outcome), ["refused"], JSON.stringify(answer));
    assert.ok(rule.problem ?? rule.results.every((each) => each.outcome === "refused"), JSON.stringify(rule));
  }
  assert.equal((await listPending(store, { userId: "unora" }))[0].record.id, id, "it still waits for the person");
});
