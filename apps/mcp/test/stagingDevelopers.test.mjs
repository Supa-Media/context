/**
 * NAMED DEVELOPERS ON TEX'S STAGING WORKER (Billy's four conditions, 2026-12-05; `src/http/stagingDevelopers.js`).
 * Off until an admin names one: unset, staging is the persona's alone. Named, a developer reaches only what their own
 * grant reaches, and through Tex's door may not share, send or delete.
 *
 * Sabotage record (2026-12-06; each applied, the named test seen failing, reverted):
 * 1. `serveTexMcp` letting a developer in without marking the session: "a named developer's share, send and delete…"
 *    fails.
 * 2. `stagingDevelopersOf` keeping the good entries of a list with a malformed one: "a malformed list names nobody"
 *    fails.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexTextsStaging } from "../src/index.js";
import { serveTexMcp, TEX_MCP_ACTION_PATH, TEX_MCP_BATCH_PATH, TEX_MCP_CALL_PATH } from "../src/http/texMcpDoor.js";
import { isStagingDeveloperBotToolsList, isStagingDeveloperSession, stagingDeveloperActionRefusal, stagingDeveloperRefusal, stagingDevelopersOf } from "../src/http/stagingDevelopers.js";
import { TEX_STAGING_DEPLOYMENT } from "../src/context/identity.js";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { withNotesOnObjects } from "./objectHomes.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";

const DEV_TOKEN = `cat_staging_dev_${"6".repeat(26)}`;
const OTHER_TOKEN = `cat_staging_odev_${"5".repeat(25)}`;
const BOT_DEV_SUPA_TOKEN = `cat_staging_botdev_${"7".repeat(23)}`;
const NON_BOT_SUPA_TOKEN = `cat_staging_nonbot_${"8".repeat(23)}`;
const BOT_OTHER_SUPA_TOKEN = `cat_staging_bototh_${"9".repeat(23)}`;
const S3_ENDPOINT = "https://s3.example-staging-dev.test";
const DEVELOPERS = "user_staging_dev ws_staging_dev";

let restoreS3;
let restoreControlPlane;
let controlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  for (const [workspaceId, slug, bucket] of [["ws_staging_dev", "stagingdev", "staging-dev"], ["ws_staging_odev", "stagingodev", "staging-odev"], ["ws_staging_supa", "stagingsupa", "staging-supa"]]) {
    controlPlane.addWorkspace(workspaceId, slug, {
      provider: "s3",
      endpoint: S3_ENDPOINT,
      region: "auto",
      bucket,
      accessKeyId: "AKIAEXAMPLEEXAMPLESD",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLESD",
      forcePathStyle: true,
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
      status: "active",
    });
    s3.bucketFor(bucket).set("index.md", { body: "# Synthetic", etag: "d0" });
  }
  await controlPlane.addGrant({ workspaceId: "ws_staging_dev", role: "owner", userId: "user_staging_dev", accessToken: DEV_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_staging_odev", role: "owner", userId: "user_staging_odev", accessToken: OTHER_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_staging_supa", role: "member", userId: "user_staging_dev", accessToken: BOT_DEV_SUPA_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_bot_runner_workhorse" });
  await controlPlane.addGrant({ workspaceId: "ws_staging_supa", role: "member", userId: "user_staging_dev", accessToken: NON_BOT_SUPA_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_staging_supa", role: "member", userId: "user_staging_odev", accessToken: BOT_OTHER_SUPA_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_bot_runner_workhorse" });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

const baseEnv = () => withNotesOnObjects(controlPlane, { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET });
const ctx = { waitUntil() {}, passThroughOnException() {} };
const rpc = (path, token, params) =>
  new Request(`https://context-mcp.binding${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
  });
const toolsSpy = () => {
  const ran = [];
  return {
    ran,
    tools: {
      call: async (params) => (ran.push(params.name), { content: [{ type: "text", text: "ok" }] }),
      action: async (params) => (ran.push(params.name), { content: [] }),
      list: async () => [],
    },
  };
};
const isRefusal = async (response) => JSON.stringify(await response.json()).includes("may not share, send or delete");

test("the developer list is off until set, and a malformed list names nobody", () => {
  assert.deepEqual(stagingDevelopersOf({}), []);
  assert.deepEqual(stagingDevelopersOf({ TEX_STAGING_DEVELOPERS: "" }), []);
  assert.deepEqual(stagingDevelopersOf({ TEX_STAGING_DEVELOPERS: "u1 w1, u2 w2" }), [{ userId: "u1", workspaceId: "w1" }, { userId: "u2", workspaceId: "w2" }]);
  for (const bad of ["u1 w1, u2", "u1 w1, a b c", "u1/x w1", Array.from({ length: 21 }, (_, i) => `u${i} w${i}`).join(",")]) {
    assert.deepEqual(stagingDevelopersOf({ TEX_STAGING_DEVELOPERS: bad }), [], bad);
  }
  const session = { actorUserId: "u1", workspaceId: "w1" };
  assert.equal(isStagingDeveloperSession(session, { TEX_STAGING_DEVELOPERS: "u1 w1" }), true);
  assert.equal(isStagingDeveloperSession({ ...session, workspaceId: "w2" }, { TEX_STAGING_DEVELOPERS: "u1 w1" }), false);
  assert.equal(isStagingDeveloperSession(session, {}), false);
});

test("with the list unset, a developer's token is refused on the staging door like anyone's", async () => {
  const { tools, ran } = toolsSpy();
  const response = await serveTexMcp(rpc(TEX_MCP_CALL_PATH, DEV_TOKEN, { name: "read_note", arguments: { path: "index.md" } }), baseEnv(), ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT });
  assert.equal(response.status, 403);
  assert.deepEqual(ran, []);
});

test("a named developer reads and edits their own notes on staging; anyone else is refused", async () => {
  const env = { ...baseEnv(), TEX_STAGING_DEVELOPERS: DEVELOPERS };
  const { tools, ran } = toolsSpy();
  for (const params of [{ name: "read_note", arguments: { path: "index.md" } }, { name: "write_note", arguments: { path: "a.md", content: "x" } }]) {
    const response = await serveTexMcp(rpc(TEX_MCP_CALL_PATH, DEV_TOKEN, params), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT, legacy: true });
    assert.equal(response.status, 200);
  }
  assert.deepEqual(ran, ["read_note", "write_note"]);
  assert.equal((await serveTexMcp(rpc(TEX_MCP_CALL_PATH, OTHER_TOKEN, { name: "read_note", arguments: { path: "index.md" } }), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
});

test("a named developer's share, send and delete calls are refused on staging, and Tex's reaching actions too", async () => {
  const env = { ...baseEnv(), TEX_STAGING_DEVELOPERS: DEVELOPERS };
  const { tools, ran } = toolsSpy();
  for (const name of ["send_email", "set_visibility", "create_link", "archive_note", "invite_member", "calendar_event", "vault_share_link", "no_such_tool"]) {
    const response = await serveTexMcp(rpc(TEX_MCP_CALL_PATH, DEV_TOKEN, { name, arguments: {} }), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT });
    assert.equal(response.status, 200, name);
    assert.ok(await isRefusal(response), name);
  }
  for (const name of ["tex_chat_home", "tex_forward_tools", "tex_control", "tex_review"]) {
    const response = await serveTexMcp(rpc(TEX_MCP_ACTION_PATH, DEV_TOKEN, { name, arguments: {} }), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT });
    assert.ok(await isRefusal(response), name);
  }
  assert.deepEqual(ran, [], "nothing refused reached a handler");
  // Production's door is unchanged for the same token.
  assert.equal((await serveTexMcp(rpc(TEX_MCP_CALL_PATH, DEV_TOKEN, { name: "send_email", arguments: {} }), env, ctx, { tools })).status, 200);
  assert.deepEqual(ran, ["send_email"]);
});

test("the refusals apply only to a session marked a staging developer", () => {
  const store = {};
  assert.equal(stagingDeveloperRefusal({ name: "send_email", arguments: {} }, store, { stagingDeveloper: false }, { legacy: true }), null);
  assert.notEqual(stagingDeveloperRefusal({ name: "send_email", arguments: {} }, store, { stagingDeveloper: true }, { legacy: true }), null);
  assert.equal(stagingDeveloperRefusal({ name: "read_note", arguments: {} }, store, { stagingDeveloper: true }, { legacy: true }), null);
  assert.equal(stagingDeveloperActionRefusal({ name: "tex_ledger" }, { stagingDeveloper: true }), null);
  assert.notEqual(stagingDeveloperActionRefusal({ name: "tex_chat_home" }, { stagingDeveloper: true }), null);
});

// Bug Basher's check of Billy's condition 2 (2026-12-05): each of these came back allowed while any write_note passed.
test("a developer's write_note passes only as a plain save of a note: mail, site, upload, comments, rows and the rest are refused", () => {
  const store = {};
  const dev = { stagingDeveloper: true };
  const refused = (params, legacy = false) => assert.notEqual(stagingDeveloperRefusal(params, store, dev, { legacy }), null, JSON.stringify(params));
  const allowed = (params, legacy = false) => assert.equal(stagingDeveloperRefusal(params, store, dev, { legacy }), null, JSON.stringify(params));
  // v2, as Tex calls them.
  refused({ name: "write", arguments: { action: "mail", args: { to: "someone@example.test", subject: "s", body: "b" } } });
  refused({ name: "manage", arguments: { action: "website", args: { action: "publish" } } });
  refused({ name: "write", arguments: { action: "rows", args: { path: "t.md", delete: { match: { a: 1 } } } } });
  refused({ name: "write", arguments: { action: "rows", args: { path: "t.md", add: [{ a: 1 }] } } });
  refused({ name: "write", arguments: { action: "comment", args: { action: "delete", path: "a.md", id: "c1" } } });
  refused({ name: "write", arguments: { action: "comment", args: { action: "add", path: "a.md", text: "hi" } } });
  refused({ name: "write", arguments: { action: "upload", args: { path: "a.png" } } });
  refused({ name: "write", arguments: { action: "save_many", args: { notes: [{ path: "a.md", content: "x" }] } } });
  refused({ name: "write", arguments: { action: "save", args: { path: "a.md", delete: true } } });
  refused({ name: "write", arguments: { action: "save", args: { path: "a.md", content: "x", visibility: "team" } } });
  allowed({ name: "write", arguments: { action: "save", args: { path: "a.md", content: "x" } } });
  allowed({ name: "write", arguments: { action: "save", args: { path: "a.md", section: "Notes", content: "x" } } });
  allowed({ name: "write", arguments: { action: "save", args: { path: "a.md", edits: [{ old: "a", new: "b" }] } } });
  allowed({ name: "write", arguments: { action: "remember", args: { fact: "Likes tea." } } });
  // Legacy names.
  for (const extra of [{ site: { action: "publish" } }, { mail: { to: "someone@example.test" } }, { comment: { action: "delete", id: "c1" } }, { rows: { delete: { match: {} } } }, { upload: {} }, { share: true }, { redact: {} }, { confirm_team_publish: true }]) {
    refused({ name: "write_note", arguments: { path: "a.md", ...extra } }, true);
  }
  refused({ name: "write_note", arguments: {} }, true);
  allowed({ name: "write_note", arguments: { path: "a.md", content: "x", expected_etag: "e1" } }, true);
  allowed({ name: "write_note", arguments: { path: "a.md", insert: { after: "x", text: "y" } } }, true);
});

test("TexTextsStaging opens a session for a named developer's workspace only while the list names them", async () => {
  const ask = (personalWorkspaceId) =>
    new Request("https://context-mcp.binding/texts/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: "+12025550123", personalWorkspaceId }) });
  assert.equal((await TexTextsStaging.fetch(ask("ws_staging_dev"), baseEnv(), ctx)).status, 403);
  assert.notEqual((await TexTextsStaging.fetch(ask("ws_staging_dev"), { ...baseEnv(), TEX_STAGING_DEVELOPERS: DEVELOPERS }, ctx)).status, 403);
  assert.equal((await TexTextsStaging.fetch(ask("ws_staging_odev"), { ...baseEnv(), TEX_STAGING_DEVELOPERS: DEVELOPERS }, ctx)).status, 403);
});

test("a named developer's bot-runner token on another workspace gets tools/list only on staging; calls, batches, actions and other tokens stay 403", async () => {
  const env = { ...baseEnv(), TEX_STAGING_DEVELOPERS: DEVELOPERS };
  const listReq = (token) =>
    new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
  const batchReq = (token) =>
    new Request(`https://context-mcp.binding${TEX_MCP_BATCH_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ calls: [{ id: 1, kind: "list" }] }),
    });

  // Helper unit checks: isStagingDeveloperSession still enforces personal workspace; bot tools/list matches bot-runner client + listed developer.
  assert.equal(isStagingDeveloperSession({ actorUserId: "u1", workspaceId: "w2", actorClientId: "context_bot_runner_workhorse" }, { TEX_STAGING_DEVELOPERS: "u1 w1" }), false);
  assert.equal(isStagingDeveloperBotToolsList({ actorUserId: "u1", workspaceId: "w2", actorClientId: "context_bot_runner_workhorse" }, { TEX_STAGING_DEVELOPERS: "u1 w1" }), true);
  assert.equal(isStagingDeveloperBotToolsList({ actorUserId: "u1", workspaceId: "w2", actorClientId: "context_texts" }, { TEX_STAGING_DEVELOPERS: "u1 w1" }), false);
  assert.equal(isStagingDeveloperBotToolsList({ actorUserId: "u1", workspaceId: "w2", actorClientId: "context_bot_runner_-bad" }, { TEX_STAGING_DEVELOPERS: "u1 w1" }), false);
  assert.equal(isStagingDeveloperBotToolsList({ actorUserId: "u2", workspaceId: "w2", actorClientId: "context_bot_runner_workhorse" }, { TEX_STAGING_DEVELOPERS: "u1 w1" }), false);
  assert.equal(isStagingDeveloperBotToolsList({ actorUserId: "u1", workspaceId: "w2", actorClientId: "context_bot_runner_workhorse" }, {}), false);

  const ran = [];
  const tools = {
    call: async (params) => (ran.push(params.name), { content: [{ type: "text", text: "ok" }] }),
    action: async (params) => (ran.push(params.name), { content: [] }),
    list: async (session) => (session.actorUserId === "user_staging_dev" ? [{ name: "tex_dev" }] : []),
  };

  // (a) @supa bot-runner token for a TEX_STAGING_DEVELOPERS user gets 200 on TexMcpStaging tools/list with tex_dev.
  const okList = await serveTexMcp(listReq(BOT_DEV_SUPA_TOKEN), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT });
  assert.equal(okList.status, 200);
  const body = await okList.json();
  assert.deepEqual(body.result.tools, [{ name: "tex_dev" }]);

  // (b) The same token still gets 403 on tools/call, /tex-mcp/batch, and /tex-mcp/action.
  assert.equal((await serveTexMcp(rpc(TEX_MCP_CALL_PATH, BOT_DEV_SUPA_TOKEN, { name: "read_note", arguments: { path: "index.md" } }), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  assert.equal((await serveTexMcp(batchReq(BOT_DEV_SUPA_TOKEN), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  assert.equal((await serveTexMcp(rpc(TEX_MCP_ACTION_PATH, BOT_DEV_SUPA_TOKEN, { name: "tex_ledger", arguments: {} }), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  assert.deepEqual(ran, []);

  // (c) Non-bot-runner or non-listed-user tokens on @supa still get 403 on tools/list, and unset list stays 403.
  assert.equal((await serveTexMcp(listReq(NON_BOT_SUPA_TOKEN), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  assert.equal((await serveTexMcp(listReq(BOT_OTHER_SUPA_TOKEN), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  assert.equal((await serveTexMcp(listReq(BOT_DEV_SUPA_TOKEN), baseEnv(), ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
});
