import { organizationChart } from "../../../packages/sdk/index.js";
import { chatgptCall } from "../src/mcp/chatgpt/call.js";
import assert from "node:assert/strict";
import { test } from "node:test";

import { APP_ROUTES } from "../src/http/appRoutes.js";

import { PRE_PARSED_RULES } from "../src/privacy/engine.js";
import { callToolForSession } from "../src/tools/session.js";

const path = "/files/project-authority";
const enabled = { env: { CONTEXT_AUTHORITY_PREVIEW: "on" } };
const session = { actorClientId: "context_console", workspaceId: "w-a", scopes: ["context:read"] };
const post = (body) => new Request("https://mcp.example.com/@acme" + path, {
  method: "POST", body: JSON.stringify(body),
});

test("the console route is off by default and checks its client, workspace and scopes before access", async () => {
  const call = APP_ROUTES.get(path);
  assert.equal(typeof call, "function");
  const body = { workspaceId: "w-a", action: "chart" };
  const unavailable = new Proxy(enabled, { get(target, name) {
    assert.equal(name, "env");
    return target[name];
  } });
  assert.equal((await call(post(body), {}, session)).status, 404);
  assert.equal((await call(post(body), unavailable, { ...session, actorClientId: "agent" })).status, 403);
  assert.equal((await call(post({ ...body, workspaceId: "w-b" }), unavailable, session)).status, 409);
  assert.equal((await call(post(body), unavailable, { ...session, scopes: [] })).status, 403);
  assert.equal((await call(post({ ...body, action: "vote" }), unavailable, session)).status, 403);
  assert.equal((await call(post({ ...body, actor: "forged" }), unavailable, session)).status, 400);
});

test("a cached MCP carrier call cannot bypass the default-off switch", async () => {
  const args = { action: "chart" };
  const answer = await callToolForSession({ name: "project_authority", arguments: args }, {}, session);
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /unknown tool/);
});

test("both surfaces return the live chart through the authenticated workspace object", async () => {
  const viewer = { ...session, actorUserId: "alice", grantId: "grant-a", role: "member" };
  const calls = [];
  const client = {
    mail: { bound: async ({ userId, grantId }) => {
      assert.equal(userId, "alice");
      assert.equal(grantId, "grant-a");
      return { served: true, bots: [] };
    } },
    readDecision: async ({ decisionId }) => {
      calls.push(decisionId);
      return { ok: false, reason: "missing" };
    },
  };
  const store = {
    ...enabled,
    treeManifest: async ({ folder }) => {
      assert.equal(folder, "organization/positions");
      return { served: true, cursor: null, entries: [] };
    },
    get: async () => ({ [PRE_PARSED_RULES]: { rules: [], overrides: new Map() } }),
    objectReading: { home: "object", scope: "team", workspaceId: "w-a", userId: "alice", client },
  };
  const response = await organizationChart.call((route, args) => APP_ROUTES.get(route)(post({ workspaceId: "w-a", ...args }), store, viewer));
  const expected = { chart: null, version: 0, myPositions: [], reviews: [], canCreate: false, issues: [], authorityStale: false };
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), expected);
  const mcp = await callToolForSession(organizationChart.mcp(), store, viewer);
  assert.equal(mcp.isError, undefined);
  assert.deepEqual(JSON.parse(mcp.content[0].text), expected);
  const refused = await callToolForSession({
    name: "manage",
    arguments: { action: "project_authority", args: { action: "retry", id: "d-invalid" } },
  }, store, viewer);
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /read-only grant/);
  const connector = await chatgptCall({ name: "read_organization", arguments: {} }, store, {
    ...viewer, scopes: ["context:read", "context:write"], chatgptContract: true,
  });
  assert.equal(connector.isError, undefined, connector.content[0].text);
  assert.deepEqual(JSON.parse(connector.content[0].text), expected);
  assert.deepEqual(calls, ["chart", "chart", "chart"]);
});

test("the SDK chart read cannot outlive a revoked binding or forge fields on either path", async () => {
  const viewer = { ...session, actorUserId: "alice", grantId: "grant-a", role: "member" };
  let checked = 0;
  const store = { ...enabled,
    get: async () => ({ [PRE_PARSED_RULES]: { rules: [], overrides: new Map() } }),
    objectReading: { home: "object", scope: "team", workspaceId: "w-a", userId: "alice",
      client: { mail: { bound: async () => { checked++; return { served: false }; } } } },
  };
  const app = (route, args) => APP_ROUTES.get(route)(post({ workspaceId: "w-a", ...args }), store, viewer);
  assert.equal((await organizationChart.call(app, { seats: true })).status, 400);
  const agent = organizationChart.mcp({ seats: true });
  assert.ok((await callToolForSession(agent, store, viewer)).isError);
  assert.equal(checked, 2);
  agent.arguments.args.actor = "forged";
  assert.ok((await callToolForSession(agent, store, viewer)).isError);
  assert.equal(checked, 2);
});
