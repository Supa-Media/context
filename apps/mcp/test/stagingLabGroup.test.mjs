/**
 * STAGING'S TEX DOOR ADMITS A NAMED DEVELOPER'S LAB TEST CHAT GRANT IN ONE OF THEIR GROUP CHATS, READS ONLY (Dev,
 * 2026-12-14: "Yes, Lab test grants only"; `src/http/stagingGroup.js` `stagingLabGroupCheckFailed`, `texMcpDoor.js`).
 *
 * Pinned: only a named developer's grant the control plane calls a Lab group grant (`texLabChat`) passes, only reaching
 * that chat's home alone, and every write and record-keeping action it asks is refused whatever its `_meta` says.
 *
 * Sabotage record (2026-12-14; each applied, the named test seen failing, reverted):
 * 1. `serveTexMcp` not trying the Lab check: "a named developer's Lab group grant reaches staging's Tex door" fails.
 * 2. `stagingLabGroupCheckFailed` not reading `texLabChat`: "…and no other group grant does" fails.
 * 3. `testChatTurn` not reading `session.stagingLabGroup`: "…its writes are refused without a test-chat mark" fails.
 *
 * Every value here is obviously fake. This repository is public.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { serveTexMcp, TEX_MCP_ACTION_PATH, TEX_MCP_CALL_PATH } from "../src/http/texMcpDoor.js";
import { TEX_STAGING_DEPLOYMENT } from "../src/context/identity.js";
import { stagingLabGroupCheckFailed } from "../src/http/stagingGroup.js";
import { normalizeSession } from "../src/sessionPayload.js";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { withNotesOnObjects } from "./objectHomes.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";

const LAB_TOKEN = `cat_staging_labgroup_${"1".repeat(21)}`;
const NO_WORD_TOKEN = `cat_staging_labnoword_${"2".repeat(20)}`;
const OTHER_DEV_TOKEN = `cat_staging_labother_${"3".repeat(21)}`;
const WIDE_TOKEN = `cat_staging_labwide_${"4".repeat(22)}`;
const OTHER_HOME_TOKEN = `cat_staging_labhome_${"5".repeat(22)}`;
const S3_ENDPOINT = "https://s3.example-staging-lab-group.test";
const DEVELOPERS = "user_staging_dev ws_staging_dev";
const CHAT_KEY = "b".repeat(64);
const HOME = "tex/groups/green-wren";
const GROUP = "context_texts_group";
const WORD = { workspaceId: "ws_staging_pin", chatHome: HOME };

let restoreS3;
let restoreControlPlane;
let controlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  for (const [workspaceId, slug, bucket] of [["ws_staging_dev", "stagingdev", "staging-dev"], ["ws_staging_pin", "stagingpin", "staging-pin"], ["ws_staging_other", "stagingother", "staging-other"]]) {
    controlPlane.addWorkspace(workspaceId, slug, {
      provider: "s3",
      endpoint: S3_ENDPOINT,
      region: "auto",
      bucket,
      accessKeyId: "AKIAEXAMPLEEXAMPLELG",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLELG",
      forcePathStyle: true,
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
      status: "active",
    });
    s3.bucketFor(bucket).set("index.md", { body: "# Synthetic", etag: "g0" });
  }
  const group = { workspaceId: "ws_staging_pin", role: "editor", clientId: GROUP, texChatId: CHAT_KEY, homeOnly: true, chatHome: HOME, scopes: ["context:read", "context:write"] };
  // The developer's Lab grant: the control plane's word, the chat's home and nothing else.
  await controlPlane.addGrant({ ...group, accessToken: LAB_TOKEN, userId: "user_staging_dev", texLabChat: WORD });
  // The developer's real turn's group grant: no Lab word.
  await controlPlane.addGrant({ ...group, accessToken: NO_WORD_TOKEN, userId: "user_staging_dev" });
  // Somebody else's grant, even with a word.
  await controlPlane.addGrant({ ...group, accessToken: OTHER_DEV_TOKEN, userId: "user_staging_other", texLabChat: WORD });
  // The Lab grant, but the chat reaches another workspace too.
  await controlPlane.addGrant({ ...group, accessToken: WIDE_TOKEN, userId: "user_staging_dev", texLabChat: WORD, alsoMemberOf: [{ workspaceId: "ws_staging_other", role: "member" }] });
  // The word for one chat, on a grant whose home is another chat's.
  await controlPlane.addGrant({ ...group, chatHome: "tex/groups/red-owl", accessToken: OTHER_HOME_TOKEN, userId: "user_staging_dev", texLabChat: WORD });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

const env = (extra = {}) => withNotesOnObjects(controlPlane, { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, TEX_STAGING_DEVELOPERS: DEVELOPERS, ...extra });
const ctx = { waitUntil() {}, passThroughOnException() {} };
const post = (token, path, params) =>
  new Request(`https://context-mcp.binding${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
  });
const action = (token, name = "tex_session", args = {}) => post(token, TEX_MCP_ACTION_PATH, { name, arguments: args });
const texTools = (ran) => ({
  call: async (params) => (ran.push(params.name), { content: [] }),
  action: async (params) => (ran.push(params.name), { content: [] }),
  list: async () => [],
});
const serve = (request, ran, e = env()) => serveTexMcp(request, e, ctx, { tools: texTools(ran), deployment: TEX_STAGING_DEPLOYMENT });

test("a named developer's Lab group grant reaches staging's Tex door", async () => {
  const ran = [];
  const response = await serve(action(LAB_TOKEN), ran);
  assert.equal(response.status, 200);
  assert.deepEqual(ran, ["tex_session"]);
});

test("...and no other group grant does: a real turn's, another person's, wide, another chat's home, no developers, list too long", async () => {
  const ran = [];
  for (const token of [NO_WORD_TOKEN, OTHER_DEV_TOKEN, WIDE_TOKEN, OTHER_HOME_TOKEN]) assert.equal((await serve(action(token), ran)).status, 403, token);
  assert.equal((await serve(action(LAB_TOKEN), ran, env({ TEX_STAGING_DEVELOPERS: "" }))).status, 403, "no developers");
  assert.equal((await serve(action(LAB_TOKEN), ran, env({ TEX_STAGING_DEVELOPERS: `${DEVELOPERS}, user_b ws_b, user_c ws_c` }))).status, 403, "list too long");
  assert.equal(ran.length, 0, "no refused call reached a tool");
});

test("...its writes and record-keeping actions are refused without a test-chat mark; its reads run", async () => {
  const ran = [];
  const write = await (await serve(post(LAB_TOKEN, TEX_MCP_CALL_PATH, { name: "write_note", arguments: { path: "x.md", content: "y" } }), ran)).json();
  assert.equal(write.result.isError, true);
  const record = await (await serve(action(LAB_TOKEN, "tex_ledger", { op: "append" }), ran)).json();
  assert.equal(record.result.isError, true);
  assert.deepEqual(ran, [], "neither reached a tool");
  await serve(post(LAB_TOKEN, TEX_MCP_CALL_PATH, { name: "read_note", arguments: { path: "index.md" } }), ran);
  assert.deepEqual(ran, ["read_note"]);
});

test("production's Tex door runs no Lab check", async () => {
  const ran = [];
  await serveTexMcp(post(LAB_TOKEN, TEX_MCP_CALL_PATH, { name: "write_note", arguments: { path: "x.md", content: "y" } }), env(), ctx, { tools: texTools(ran) });
  assert.deepEqual(ran, ["write_note"], "production's own write rules decide there, as before");
});

test("only the control plane's whole home, beside a group chat, is a Lab word", () => {
  const raw = { grantId: "g", clientId: GROUP, actorUserId: "user_staging_dev", scopes: [], defaultWorkspaceId: "ws_staging_pin", workspaces: [{ workspaceId: "ws_staging_pin", role: "editor", homeOnly: true, chatHome: HOME }], texChatId: CHAT_KEY };
  assert.deepEqual(normalizeSession({ ...raw, texLabChat: WORD }).texLabChat, WORD);
  for (const value of [undefined, true, {}, { workspaceId: "ws_staging_pin" }, { workspaceId: "ws_staging_pin", chatHome: "notes/x" }]) {
    assert.equal(normalizeSession({ ...raw, texLabChat: value }).texLabChat, undefined, JSON.stringify(value));
  }
  assert.equal(normalizeSession({ ...raw, texChatId: undefined, texLabChat: WORD }).texLabChat, undefined, "no chat, no word");
});

test("a refusal names the check that failed, and anything unreadable refuses", () => {
  const ok = { actorClientId: GROUP, actorUserId: "user_staging_dev", texChatId: CHAT_KEY, texLabChat: WORD, workspaces: [{ workspaceId: "ws_staging_pin", homeOnly: true, chatHome: HOME }], setupReach: null };
  const e = { TEX_STAGING_DEVELOPERS: DEVELOPERS };
  assert.equal(stagingLabGroupCheckFailed(ok, e), null);
  assert.equal(stagingLabGroupCheckFailed(ok, {}), "no_developers");
  assert.equal(stagingLabGroupCheckFailed({ ...ok, actorClientId: "context_texts" }, e), "not_group");
  assert.equal(stagingLabGroupCheckFailed({ ...ok, actorUserId: "user_staging_other" }, e), "not_developer");
  assert.equal(stagingLabGroupCheckFailed({ ...ok, texLabChat: undefined }, e), "not_lab_chat");
  assert.equal(stagingLabGroupCheckFailed({ ...ok, texChatId: undefined }, e), "not_lab_chat");
  assert.equal(stagingLabGroupCheckFailed({ ...ok, workspaces: [...ok.workspaces, { workspaceId: "ws_staging_dev" }] }, e), "reaches_other_workspaces", "the developer's own workspace too");
  assert.equal(stagingLabGroupCheckFailed({ ...ok, workspaces: [{ workspaceId: "ws_staging_pin", homeOnly: true, chatHome: "tex/groups/red-owl" }] }, e), "reaches_other_workspaces", "another chat's home");
  assert.equal(stagingLabGroupCheckFailed({ ...ok, setupReach: { workspaceId: "ws_staging_pin" } }, e), "reaches_other_workspaces", "the pin's setup");
  const trap = new Proxy(ok, { get: (target, key) => { if (key === "workspaces") throw new Error("boom"); return target[key]; } });
  assert.equal(stagingLabGroupCheckFailed(trap, e), "unreadable");
});
