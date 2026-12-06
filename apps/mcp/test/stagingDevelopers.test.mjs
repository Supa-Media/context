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
import { serveTexMcp, TEX_MCP_ACTION_PATH, TEX_MCP_CALL_PATH } from "../src/http/texMcpDoor.js";
import { isStagingDeveloperSession, narrowedToDeveloper, stagingDeveloperActionRefusal, stagingDeveloperRefusal, stagingDevelopersOf } from "../src/http/stagingDevelopers.js";
import { TEX_STAGING_DEPLOYMENT } from "../src/context/identity.js";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";

const DEV_TOKEN = `cat_staging_dev_${"6".repeat(26)}`;
const OTHER_TOKEN = `cat_staging_odev_${"5".repeat(25)}`;
const S3_ENDPOINT = "https://s3.example-staging-dev.test";
const DEVELOPERS = "user_staging_dev ws_staging_dev";
// The same developer on a connection that also reaches another workspace (`alsoMemberOf`), as a staff member's does.
const REACHING_TOKEN = `cat_staging_dev_reach${"4".repeat(21)}`;

let restoreS3;
let restoreControlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  for (const [workspaceId, slug, bucket] of [["ws_staging_dev", "stagingdev", "staging-dev"], ["ws_staging_odev", "stagingodev", "staging-odev"]]) {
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
  await controlPlane.addGrant({
    workspaceId: "ws_staging_dev",
    role: "owner",
    userId: "user_staging_dev",
    accessToken: REACHING_TOKEN,
    scopes: ["context:read", "context:write"],
    clientId: "context_texts",
    alsoMemberOf: [{ workspaceId: "ws_staging_odev", role: "member" }],
  });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

const baseEnv = () => ({ CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET });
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

/*
  A developer's staging session is their own grant, and a staff member's grant reaches the shared contexts they belong
  to as well (`contextsFor` is `session.workspaces`, and Tex's door opens another context on it). Staging code is the
  party this door keeps bounded, so its reach has to be the one workspace it was named for -- which is the clause the
  persona check beside it already carries, for the reason stated there: "a persona later added to a shared workspace
  stops passing rather than carrying staging into it." The narrowing on writes does not stand in for it: a read passes,
  and so do the four writes, in whatever context the call names.
*/
test("a named developer's session is narrowed to the one workspace, not refused for reaching another", () => {
  const env = { TEX_STAGING_DEVELOPERS: DEVELOPERS };
  const own = { actorUserId: "user_staging_dev", workspaceId: "ws_staging_dev", workspaces: [{ workspaceId: "ws_staging_dev" }] };
  assert.equal(isStagingDeveloperSession(own, env), true);
  // Every account also reaches the pinned workspace (`@context-lc`), so refusing that session refuses them all --
  // what #382 found for the persona. The reach is dropped instead, which is what bounds it: `sessionForContext`
  // resolves a named context only from `session.workspaces`.
  const reaching = { ...own, workspaces: [{ workspaceId: "ws_staging_dev" }, { workspaceId: "ws_staging_odev", slug: "stagingodev" }] };
  assert.equal(isStagingDeveloperSession(narrowedToDeveloper(reaching, env), env), true);
  assert.deepEqual(reaching.workspaces, [{ workspaceId: "ws_staging_dev" }], "narrowed in place, so the rest of the request cannot reach it");
  // Nobody else's session is narrowed: it is left for the check to refuse.
  const stranger = { actorUserId: "user_staging_odev", workspaceId: "ws_staging_odev", workspaces: [{ workspaceId: "ws_staging_odev" }, { workspaceId: "ws_staging_dev" }] };
  assert.equal(isStagingDeveloperSession(narrowedToDeveloper(stranger, env), env), false);
  assert.equal(stranger.workspaces.length, 2, "untouched");
  assert.equal(isStagingDeveloperSession({ ...own, workspaces: [{ workspaceId: "ws_staging_other" }] }, env), false, "a session that reaches only elsewhere is refused");
});

test("staging serves a developer's connection that reaches another workspace, with that reach dropped", async () => {
  const env = { ...baseEnv(), TEX_STAGING_DEVELOPERS: DEVELOPERS };
  const { tools, ran } = toolsSpy();
  const call = () => rpc(TEX_MCP_CALL_PATH, REACHING_TOKEN, { name: "read_note", arguments: { path: "index.md" } });
  assert.equal((await serveTexMcp(call(), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT, legacy: true })).status, 200);
  assert.deepEqual(ran, ["read_note"], "its own read is served");
  assert.equal((await serveTexMcp(call(), env, ctx, { tools, legacy: true })).status, 200, "production's door is unchanged");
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

/*
  The same lesson one tool further: a name is not an operation. `save_context` is on the allowed list too and takes
  `visibility` and `confirm_team_publish` -- the two keys this file already refuses on `write_note` -- so the turn
  could still file a note every team-access connection on that workspace reads, which is the "share" the refusal
  names. On the v2 surface `write:save_session` is refused already (it is not one of the two allowed v2 writes); by
  its own name it passed, as `send_email` does not.
*/
test("a developer's save_context may not choose the archive's tier", () => {
  const store = {};
  const dev = { stagingDeveloper: true };
  const refused = (params, legacy = false) => assert.notEqual(stagingDeveloperRefusal(params, store, dev, { legacy }), null, JSON.stringify(params));
  const allowed = (params, legacy = false) => assert.equal(stagingDeveloperRefusal(params, store, dev, { legacy }), null, JSON.stringify(params));
  const archive = { platform: "claude", content: "what mattered" };
  for (const extra of [{ visibility: "team" }, { visibility: "team", confirm_team_publish: true }, { confirm_team_publish: true }, { visibility: "private" }]) {
    refused({ name: "save_context", arguments: { ...archive, ...extra } });
    refused({ name: "save_context", arguments: { ...archive, ...extra } }, true);
  }
  allowed({ name: "save_context", arguments: archive });
  allowed({ name: "save_context", arguments: { ...archive, completeness: "summary", title: "A session", session_id: "s1" } }, true);
  allowed({ name: "remember", arguments: { fact: "Likes tea." } });
  allowed({ name: "fill_dates", arguments: { after: "2026-12-01" } });
});

test("TexTextsStaging opens a session for a named developer's workspace only while the list names them", async () => {
  const ask = (personalWorkspaceId) =>
    new Request("https://context-mcp.binding/texts/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: "+12025550123", personalWorkspaceId }) });
  assert.equal((await TexTextsStaging.fetch(ask("ws_staging_dev"), baseEnv(), ctx)).status, 403);
  assert.notEqual((await TexTextsStaging.fetch(ask("ws_staging_dev"), { ...baseEnv(), TEX_STAGING_DEVELOPERS: DEVELOPERS }, ctx)).status, 403);
  assert.equal((await TexTextsStaging.fetch(ask("ws_staging_odev"), { ...baseEnv(), TEX_STAGING_DEVELOPERS: DEVELOPERS }, ctx)).status, 403);
});
