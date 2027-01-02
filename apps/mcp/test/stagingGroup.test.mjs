/**
 * STAGING'S GATEWAY DOOR ADMITS THE SIMULATOR'S GROUP AND NO OTHER (Sayo via Billy, 2026-12-06, six
 * conditions; `src/http/stagingGroup.js`, `GatewayStaging` in `src/index.js`).
 *
 * Bug Basher's condition-4 tests, held here: a real group's grant is refused, a grant reaching any chat home but a
 * staging-only chat's is refused, and the simulator's own group grant is admitted.
 *
 * Sabotage record (2026-12-07; each applied, the named test seen failing, reverted):
 * 1. `stagingGroupCheckFailed` not reading `texStagingChat`: "a real group's grant is refused…" fails.
 * 2. The `homeOnly` row check dropped (any row passes): "a group grant reaching a non-staging chat home…" fails.
 * 3. `normalizeSession` passing `texStagingChat` through as sent: "only the control plane's true…" fails.
 * 4. The developer-list cap removed: "a developer list longer than two shuts the group door" fails.
 * 5. The home check not comparing `chatHome` to the word's (Bug Basher's gap 1, 2026-12-07): "a staging word for one chat
 *    on a grant reaching another chat's home is refused" fails.
 * 6. The setup row checked as any home rather than the word's (gap 2): "a refusal names the check…" fails at "a setup
 *    row on another chat's home".
 *
 * Tex's group turn runs in Tex's own Worker since late 2026-12 and calls `TexMcpStaging`, never `GatewayStaging`, so the
 * same check guards that door (`src/http/texMcpDoor.js`; byname run of 2026-12-07 11:52 PM ET: zero `GatewayStaging`
 * calls). Sabotage record (2026-12-08):
 * 7. `serveTexMcp` not admitting a group grant on staging: "the simulator's group grant reaches staging's Tex door…" fails.
 * 8. `serveTexMcp` admitting every group grant on staging (check skipped): "…and no other group grant does" fails.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { GatewayStaging, TexMcpStaging } from "../src/index.js";
import { serveTexMcp, TEX_MCP_ACTION_PATH } from "../src/http/texMcpDoor.js";
import { TEX_STAGING_DEPLOYMENT } from "../src/context/identity.js";
import { stagingGroupCheckFailed } from "../src/http/stagingGroup.js";
import { normalizeSession } from "../src/sessionPayload.js";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { withNotesOnObjects } from "./objectHomes.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";

const SIM_GROUP_TOKEN = `cat_staging_simgroup_${"1".repeat(21)}`;
const REAL_GROUP_TOKEN = `cat_staging_realgroup_${"2".repeat(20)}`;
const OTHER_GROUP_TOKEN = `cat_staging_othergroup_${"3".repeat(19)}`;
const WIDE_GROUP_TOKEN = `cat_staging_widegroup_${"4".repeat(20)}`;
const PIN_GROUP_TOKEN = `cat_staging_pingroup_${"5".repeat(21)}`;
const S3_ENDPOINT = "https://s3.example-staging-group.test";
const PERSONA = "user_staging_persona ws_staging_persona";
const CHAT_KEY = "a".repeat(64);
const HOME = "tex/groups/blue-fox";
const GROUP = "context_texts_group";
const WORD = { workspaceId: "ws_staging_pin", chatHome: HOME };
const OTHER_HOME_TOKEN = `cat_staging_otherhome_${"6".repeat(20)}`;

let restoreS3;
let restoreControlPlane;
let controlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  for (const [workspaceId, slug, bucket] of [["ws_staging_persona", "stagingpersona", "staging-persona"], ["ws_staging_pin", "stagingpin", "staging-pin"], ["ws_staging_other", "stagingother", "staging-other"]]) {
    controlPlane.addWorkspace(workspaceId, slug, {
      provider: "s3",
      endpoint: S3_ENDPOINT,
      region: "auto",
      bucket,
      accessKeyId: "AKIAEXAMPLEEXAMPLESG",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLESG",
      forcePathStyle: true,
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
      status: "active",
    });
    s3.bucketFor(bucket).set("index.md", { body: "# Synthetic", etag: "g0" });
  }
  const group = { workspaceId: "ws_staging_pin", role: "editor", clientId: GROUP, texChatId: CHAT_KEY, homeOnly: true, chatHome: HOME, scopes: ["context:read", "context:write"] };
  // The simulator's group: the persona's grant, the control plane's two words, the chat's home and nothing else.
  await controlPlane.addGrant({ ...group, accessToken: SIM_GROUP_TOKEN, userId: "user_staging_persona", texLivePersona: true, texStagingChat: WORD });
  // A real group the persona is in: the control plane does not call it staging-only.
  await controlPlane.addGrant({ ...group, accessToken: REAL_GROUP_TOKEN, userId: "user_staging_persona", texLivePersona: true });
  // Somebody else's group grant, even if a word said staging.
  await controlPlane.addGrant({ ...group, accessToken: OTHER_GROUP_TOKEN, userId: "user_staging_other", texStagingChat: WORD });
  // The simulator's grant, but reaching another workspace too.
  await controlPlane.addGrant({ ...group, accessToken: WIDE_GROUP_TOKEN, userId: "user_staging_persona", texLivePersona: true, texStagingChat: WORD, alsoMemberOf: [{ workspaceId: "ws_staging_other", role: "member" }] });
  // The staging word for the simulator's chat, on a grant whose one home is another (real) chat's.
  await controlPlane.addGrant({ ...group, chatHome: "tex/groups/red-owl", accessToken: OTHER_HOME_TOKEN, userId: "user_staging_persona", texLivePersona: true, texStagingChat: WORD });
  // The simulator's grant, but on the pin as a whole rather than the chat's home row.
  await controlPlane.addGrant({ ...group, homeOnly: undefined, chatHome: undefined, accessToken: PIN_GROUP_TOKEN, userId: "user_staging_persona", texLivePersona: true, texStagingChat: WORD });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

const env = (extra = {}) => withNotesOnObjects(controlPlane, { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, TEX_STAGING_PERSONA: PERSONA, ...extra });
const ctx = { waitUntil() {}, passThroughOnException() {} };
const agent = (token) => new Request("https://context-mcp.binding/agent", { method: "POST", headers: { Authorization: `Bearer ${token}` } });

async function logged(run) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    return { result: await run(), lines };
  } finally {
    console.log = original;
  }
}

test("the simulator's staging-only group grant reaches the gateway", async () => {
  assert.notEqual((await GatewayStaging.fetch(agent(SIM_GROUP_TOKEN), env(), ctx)).status, 403);
});

test("a real group's grant is refused, though it is the test account's", async () => {
  assert.equal((await GatewayStaging.fetch(agent(REAL_GROUP_TOKEN), env(), ctx)).status, 403);
});

test("another person's group grant is refused, whatever word it carries", async () => {
  assert.equal((await GatewayStaging.fetch(agent(OTHER_GROUP_TOKEN), env(), ctx)).status, 403);
});

test("a group grant reaching a non-staging chat home, the pin, or another workspace is refused", async () => {
  assert.equal((await GatewayStaging.fetch(agent(WIDE_GROUP_TOKEN), env(), ctx)).status, 403);
  assert.equal((await GatewayStaging.fetch(agent(PIN_GROUP_TOKEN), env(), ctx)).status, 403);
});

test("a staging word for one chat on a grant reaching another chat's home is refused", async () => {
  assert.equal((await GatewayStaging.fetch(agent(OTHER_HOME_TOKEN), env(), ctx)).status, 403);
});

test("every group grant is refused while the persona is unset", async () => {
  const unset = env();
  delete unset.TEX_STAGING_PERSONA;
  assert.equal((await GatewayStaging.fetch(agent(SIM_GROUP_TOKEN), unset, ctx)).status, 403);
});

test("a developer list longer than two shuts the group door", async () => {
  const two = "user_a ws_a, user_b ws_b";
  assert.notEqual((await GatewayStaging.fetch(agent(SIM_GROUP_TOKEN), env({ TEX_STAGING_DEVELOPERS: two }), ctx)).status, 403);
  assert.equal((await GatewayStaging.fetch(agent(SIM_GROUP_TOKEN), env({ TEX_STAGING_DEVELOPERS: `${two}, user_c ws_c` }), ctx)).status, 403);
});

test("the door logs each group grant as one word, never an id", async () => {
  const { lines } = await logged(async () => {
    await GatewayStaging.fetch(agent(SIM_GROUP_TOKEN), env(), ctx);
    await GatewayStaging.fetch(agent(REAL_GROUP_TOKEN), env(), ctx);
  });
  const events = lines.filter((line) => line.includes("staging_gateway_group"));
  assert.deepEqual(events.map((line) => JSON.parse(line)), [{ event: "staging_gateway_group", door: "gateway", outcome: "admitted" }, { event: "staging_gateway_group", door: "gateway", outcome: "refused" }]);
  for (const line of lines) for (const id of ["user_staging", "ws_staging", CHAT_KEY, HOME]) assert.ok(!line.includes(id), `logged ${id}`);
});

test("only the control plane's whole home, beside a group chat, makes a chat staging-only", () => {
  const raw = { grantId: "g", clientId: GROUP, actorUserId: "user_staging_persona", scopes: [], defaultWorkspaceId: "ws_staging_pin", workspaces: [{ workspaceId: "ws_staging_pin", role: "editor", homeOnly: true, chatHome: HOME }], texChatId: CHAT_KEY };
  assert.deepEqual(normalizeSession({ ...raw, texStagingChat: WORD }).texStagingChat, WORD);
  for (const value of [undefined, true, "true", 1, {}, [], { workspaceId: "ws_staging_pin" }, { chatHome: HOME }, { workspaceId: "", chatHome: HOME }, { workspaceId: "ws_staging_pin", chatHome: "notes/x" }]) {
    assert.equal(normalizeSession({ ...raw, texStagingChat: value }).texStagingChat, undefined, JSON.stringify(value));
  }
  assert.equal(normalizeSession({ ...raw, texChatId: undefined, texStagingChat: WORD }).texStagingChat, undefined, "no chat, no word");
  assert.equal(normalizeSession({ ...raw, clientId: "context_texts", texStagingChat: WORD }).texStagingChat, undefined, "not a group client");
});

test("a refusal names the check that failed, and anything unreadable refuses", () => {
  const ok = { actorClientId: GROUP, actorUserId: "user_staging_persona", texLivePersona: true, texChatId: CHAT_KEY, texStagingChat: WORD, workspaces: [{ workspaceId: "ws_staging_pin", homeOnly: true, chatHome: HOME }, { workspaceId: "ws_staging_persona" }], setupReach: { workspaceId: "ws_staging_pin", homeOnly: true, chatHome: HOME } };
  const e = { TEX_STAGING_PERSONA: PERSONA };
  assert.equal(stagingGroupCheckFailed(ok, e), null);
  assert.equal(stagingGroupCheckFailed(ok, {}), "persona_unset");
  assert.equal(stagingGroupCheckFailed({ ...ok, actorClientId: "context_texts" }, e), "not_group");
  assert.equal(stagingGroupCheckFailed({ ...ok, actorUserId: "user_staging_other" }, e), "not_persona_user");
  assert.equal(stagingGroupCheckFailed({ ...ok, texLivePersona: undefined }, e), "not_test_account");
  assert.equal(stagingGroupCheckFailed({ ...ok, texStagingChat: undefined }, e), "not_staging_chat");
  assert.equal(stagingGroupCheckFailed({ ...ok, texChatId: undefined }, e), "not_staging_chat");
  assert.equal(stagingGroupCheckFailed({ ...ok, workspaces: [{ workspaceId: "ws_staging_persona" }] }, e), "reaches_other_workspaces", "no home");
  assert.equal(stagingGroupCheckFailed({ ...ok, workspaces: [...ok.workspaces, { workspaceId: "ws_staging_pin", homeOnly: true, chatHome: "tex/groups/red-owl" }] }, e), "reaches_other_workspaces", "two homes");
  assert.equal(stagingGroupCheckFailed({ ...ok, setupReach: { workspaceId: "ws_staging_pin", setupOnly: true } }, e), "reaches_other_workspaces", "the pin's setup");
  assert.equal(stagingGroupCheckFailed({ ...ok, setupReach: { workspaceId: "ws_staging_pin", homeOnly: true, chatHome: "tex/groups/red-owl" } }, e), "reaches_other_workspaces", "a setup row on another chat's home");
  assert.equal(stagingGroupCheckFailed({ ...ok, workspaces: [{ workspaceId: "ws_staging_pin", homeOnly: true, chatHome: "tex/groups/red-owl" }] }, e), "reaches_other_workspaces", "another chat's home");
  assert.equal(stagingGroupCheckFailed({ ...ok, workspaces: [{ workspaceId: "ws_staging_other", homeOnly: true, chatHome: HOME }] }, e), "reaches_other_workspaces", "the home's folder in another workspace");
  assert.equal(stagingGroupCheckFailed({ ...ok, texStagingChat: true }, e), "not_staging_chat", "a bare true");
  assert.equal(stagingGroupCheckFailed({ ...ok, workspaces: "ws" }, e), "reaches_other_workspaces");
  const trap = new Proxy(ok, { get: (target, key) => { if (key === "workspaces") throw new Error("boom"); return target[key]; } });
  assert.equal(stagingGroupCheckFailed(trap, e), "unreadable");
});

const texCall = (token) =>
  new Request(`https://context-mcp.binding${TEX_MCP_ACTION_PATH}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_state", arguments: {} } }),
  });
const texTools = (ran) => ({ call: async () => ({ content: [] }), action: async (_params, store) => (ran.push(store.actor), { content: [] }), list: async () => [] });

test("the simulator's group grant reaches staging's Tex door, its calls stamped staging", async () => {
  const ran = [];
  const response = await serveTexMcp(texCall(SIM_GROUP_TOKEN), env(), ctx, { tools: texTools(ran), deployment: TEX_STAGING_DEPLOYMENT });
  assert.equal(response.status, 200);
  assert.equal(ran.length, 1);
  assert.equal(ran[0].deployment, TEX_STAGING_DEPLOYMENT);
  assert.notEqual((await TexMcpStaging.fetch(texCall(SIM_GROUP_TOKEN), env(), ctx)).status, 403);
});

test("...and no other group grant does: real, another person's, wide, the pin, another chat's home, persona unset, list too long", async () => {
  const ran = [];
  const refused = async (token, e = env()) => assert.equal((await serveTexMcp(texCall(token), e, ctx, { tools: texTools(ran), deployment: TEX_STAGING_DEPLOYMENT })).status, 403, token);
  for (const token of [REAL_GROUP_TOKEN, OTHER_GROUP_TOKEN, WIDE_GROUP_TOKEN, PIN_GROUP_TOKEN, OTHER_HOME_TOKEN]) await refused(token);
  const unset = env();
  delete unset.TEX_STAGING_PERSONA;
  await refused(SIM_GROUP_TOKEN, unset);
  await refused(SIM_GROUP_TOKEN, env({ TEX_STAGING_DEVELOPERS: "user_a ws_a, user_b ws_b, user_c ws_c" }));
  assert.equal(ran.length, 0, "no refused call reached a tool");
});

test("staging's Tex door logs each group grant as one word with its door, never an id", async () => {
  const { lines } = await logged(async () => {
    await serveTexMcp(texCall(SIM_GROUP_TOKEN), env(), ctx, { tools: texTools([]), deployment: TEX_STAGING_DEPLOYMENT });
    await serveTexMcp(texCall(REAL_GROUP_TOKEN), env(), ctx, { tools: texTools([]), deployment: TEX_STAGING_DEPLOYMENT });
  });
  const events = lines.filter((line) => line.includes("staging_gateway_group")).map((line) => JSON.parse(line));
  assert.deepEqual(events, [{ event: "staging_gateway_group", door: "tex_mcp", outcome: "admitted" }, { event: "staging_gateway_group", door: "tex_mcp", outcome: "refused" }]);
  for (const line of lines.filter((l) => l.includes("staging_gateway_group"))) for (const id of ["user_staging", "ws_staging", CHAT_KEY, HOME]) assert.ok(!line.includes(id), `logged ${id}`);
});

test("production's Tex door is unchanged: no staging check runs there", async () => {
  const { lines } = await logged(async () => await serveTexMcp(texCall(REAL_GROUP_TOKEN), env(), ctx, { tools: texTools([]) }));
  assert.ok(!lines.some((line) => line.includes("staging_gateway_group")));
});
