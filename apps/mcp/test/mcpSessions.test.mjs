/**
 * `/mcp` keeps one resolved session per token for at most ten seconds (`src/http/mcpSessions.js`, Sayo, 2026-12-02, on
 * Architect's conditions: `docs/decisions/texting-assistant/tex-service.md`).
 *
 * Architect's revocation test is the first two checks: a grant revoked in the control plane is refused once the fixed
 * ten-second window is up and reads nothing, and a grant revoked through this gateway is refused at once. The rest are
 * the attacks on a cache that outlives a request: a refusal remembered, two tokens sharing an answer, a binding kept,
 * the key being the token, and the switch not switching.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `MCP_SESSION_TTL_MS` raised to a minute
 *     → "a grant revoked in the control plane is refused once the ten seconds are up" fails
 *   `mcpSessionsFor` no longer registering its copy with `forgottenOnRevoke`
 *     → "a grant revoked through this gateway is refused at once" fails
 *   `mcpRoute.js` building its control plane without `mcpControlPlane`
 *     → "a token's second /mcp request within ten seconds asks for its session once", the revoke and the key checks fail
 *   `serveMcp` no longer calling `recheckKeptSession` on a storage refusal
 *     → "a grant revoked in the control plane …" fails (503 within the window), and tenancy's "a control plane
 *       outage refuses rather than falling back" and "…is revoked anyway" fail
 *   `mcpControlPlane` no longer wrapping `reportToolsListed`
 *     → "a tools/list forgets the kept session …" fails here, and toolNews.test.mjs "after the client fetches
 *       tools/list, the old news is gone" fails
 *   `mcpControlPlane` ignoring `MCP_SESSIONS=off`
 *     → "MCP_SESSIONS=off resolves every request" fails
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { authorityPreviewEnv } from "../src/approvals/authorityPreviewEnv.js";
import { MCP_SESSION_TTL_MS, mcpSessionsFor } from "../src/http/mcpSessions.js";
import { doorSessionsFor } from "../src/http/texDoorSessions.js";
import { createControlPlane } from "../src/controlPlane.js";
import { revokeAnywhere } from "../src/oauth/objectGrants.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend, sha256Hex } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-mcp-sessions.test";
const KEPT_TOKEN = `cat_mcpsess_kept_${"0".repeat(22)}`;
const OTHER_TOKEN = `cat_mcpsess_other_${"1".repeat(21)}`;
const REVOKED_TOKEN = `cat_mcpsess_gone_${"2".repeat(22)}`;
const UNPLUGGED_TOKEN = `cat_mcpsess_unplug_${"3".repeat(20)}`;
const NOBODY_TOKEN = `cat_mcpsess_nobody_${"4".repeat(20)}`;
const OFF_TOKEN = `cat_mcpsess_off_${"5".repeat(23)}`;
const CODEX_TOKEN = `cat_mcpsess_codex_${"6".repeat(21)}`;
const DEV_SECRET = "DEV-MCP-MARKER the launch is on the ninth";
const EVE_SECRET = "EVE-MCP-MARKER her own plans";
const base = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };
const env = { ...base };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEMS",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEMS",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

let stub;
let restoreS3;
const grants = {};
let at = Date.now();
const time = { now: () => at, move: (ms) => (at += ms) };

before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  stub = createControlPlaneStub();
  stub.install();
  stub.serveTreesFrom(null, { s3 });
  notesOnObjects(stub, base);
  env.WORKSPACE_STORE = base.WORKSPACE_STORE;
  stub.addWorkspace("ws_mcpsess_dev", "mcpsessdev", storage("mcpsess-dev"));
  stub.addWorkspace("ws_mcpsess_eve", "mcpsesseve", storage("mcpsess-eve"));
  s3.bucketFor("mcpsess-dev").set("index.md", { body: "# Dev", etag: "d0" });
  s3.bucketFor("mcpsess-dev").set("projects/secret.md", { body: `# Secret\n\n${DEV_SECRET}\n`, etag: "d1" });
  s3.bucketFor("mcpsess-eve").set("index.md", { body: "# Eve", etag: "e0" });
  s3.bucketFor("mcpsess-eve").set("projects/secret.md", { body: `# Mine\n\n${EVE_SECRET}\n`, etag: "e1" });
  const scopes = ["context:read", "context:write", "context:private"];
  const dev = { workspaceId: "ws_mcpsess_dev", role: "owner", userId: "user_mcpsess_dev", scopes, clientId: "some_mcp_client" };
  grants.kept = await stub.addGrant({ ...dev, accessToken: KEPT_TOKEN });
  grants.other = await stub.addGrant({ workspaceId: "ws_mcpsess_eve", role: "owner", userId: "user_mcpsess_eve", accessToken: OTHER_TOKEN, scopes, clientId: "some_mcp_client" });
  grants.revoked = await stub.addGrant({ ...dev, accessToken: REVOKED_TOKEN });
  grants.unplugged = await stub.addGrant({ ...dev, accessToken: UNPLUGGED_TOKEN });
  grants.off = await stub.addGrant({ ...dev, accessToken: OFF_TOKEN });
  await stub.addGrant({
    ...dev,
    clientId: "codex",
    accessToken: CODEX_TOKEN,
    alsoMemberOf: [{ workspaceId: "ws_mcpsess_eve", role: "editor" }],
  });
  // The env's own copy, on the test's clock, made before any request does.
  mcpSessionsFor(env, { now: time.now });
});
after(() => {
  restoreS3?.();
});

/** One `/mcp` fetch of the secret note, or of `method`. */
async function mcp(token, onEnv = env, method = null, params = {}, path = "/mcp") {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request(`https://mcp.context.test${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify(
        method === null
          ? { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id: "projects/secret.md" } } }
          : { jsonrpc: "2.0", id: 1, method, params },
      ),
    }),
    onEnv,
    ctx,
  );
  const text = await response.text();
  await settle();
  return { status: response.status, text };
}

test("project authority is scoped to the resolved workspace of a Codex connection", async () => {
  const scoped = { ...base, CONTEXT_AUTHORITY_PREVIEW_WORKSPACE: "mcpsessdev" };
  const chart = { name: "manage", arguments: { action: "project_authority", args: { action: "chart" } } };
  const enabled = await mcp(CODEX_TOKEN, scoped, "tools/call", chart);
  assert.equal(enabled.status, 200);
  // The authority handler receives the call: a workspace with no chart yet.
  assert.match(enabled.text, /"chart\\?":null/);

  const other = await mcp(CODEX_TOKEN, scoped, "tools/call", chart, "/@mcpsesseve/mcp");
  assert.equal(other.status, 200);
  assert.doesNotMatch(other.text, /"chart\\?":null/);
  assert.match(other.text, /project_authority/);

  const routed = await mcp(CODEX_TOKEN, scoped, "tools/call", {
    ...chart,
    arguments: { ...chart.arguments, context: "@mcpsesseve" },
  });
  assert.match(routed.text, /unknown tool: project_authority/);

  const legacy = await mcp(CODEX_TOKEN, { ...base, CONTEXT_AUTHORITY_PREVIEW: "on" }, "tools/call", chart);
  assert.doesNotMatch(legacy.text, /"chart\\?":null/);
  assert.match(legacy.text, /project_authority/);

  const listed = await mcp(CODEX_TOKEN, scoped, "tools/list", {}, "/mcp/chatgpt/v2");
  assert.match(listed.text, /read_organization/);
  const otherList = await mcp(CODEX_TOKEN, scoped, "tools/list", {}, "/@mcpsesseve/mcp/chatgpt/v2");
  assert.equal(otherList.status, 200);
  assert.doesNotMatch(otherList.text, /read_organization/);
});

test("all gateway deployments enable project authority for every resolved workspace", async () => {
  const config = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const sections = config.split(/^\[(.+)\]\s*$/m);
  for (const name of ["vars", "env.staging.vars", "env.preview.vars"]) {
    const section = sections.indexOf(name);
    assert.ok(section > 0, name);
    assert.match(sections[section + 1], /^CONTEXT_AUTHORITY_PREVIEW_WORKSPACE = "\*"$/m, name);
  }

  const defaults = { ...base, CONTEXT_AUTHORITY_PREVIEW_WORKSPACE: "*" };
  for (const path of ["/mcp/chatgpt/v2", "/@mcpsesseve/mcp/chatgpt/v2"]) {
    const listed = await mcp(CODEX_TOKEN, defaults, "tools/list", {}, path);
    assert.equal(listed.status, 200);
    assert.match(listed.text, /read_organization/);
  }
  const refused = await mcp(OTHER_TOKEN, defaults, "tools/list", {}, "/@mcpsessdev/mcp/chatgpt/v2");
  assert.equal(refused.status, 403);
  assert.doesNotMatch(refused.text, /read_organization/);

  assert.equal(authorityPreviewEnv(defaults)?.CONTEXT_AUTHORITY_PREVIEW, undefined);
  assert.equal(authorityPreviewEnv(defaults, { workspaceId: "id" })?.CONTEXT_AUTHORITY_PREVIEW, undefined);
  for (const selector of ["", "unknown", true]) {
    const invalid = { CONTEXT_AUTHORITY_PREVIEW_WORKSPACE: selector };
    const session = { workspaceId: "id", workspaceSlug: "mcpsessdev" };
    assert.equal(authorityPreviewEnv(invalid, session)?.CONTEXT_AUTHORITY_PREVIEW, undefined);
  }
});

/** The control plane paths asked while `run` ran. */
async function pathsAsked(run) {
  const from = stub.calls.length;
  await run();
  return stub.calls.slice(from).map((call) => call.path);
}
const countOf = (paths, path) => paths.filter((entry) => entry === path).length;

test("a grant revoked in the control plane is refused once the ten seconds are up, and reads nothing", async () => {
  assert.ok((await mcp(REVOKED_TOKEN)).text.includes(DEV_SECRET));
  stub.revoke(grants.revoked);
  // Within the window the kept session still answers, but the binding is opened per request with the token and the
  // control plane refuses it for a revoked grant; the kept session is then dropped and the token asked again, so the
  // answer is the same refusal a request that kept nothing gets.
  assert.equal(MCP_SESSION_TTL_MS, 10_000, "the stale window Tess approved is ten seconds");
  time.move(10_000 - 1);
  const early = await mcp(REVOKED_TOKEN);
  assert.equal(early.status, 401);
  assert.ok(!early.text.includes(DEV_SECRET));
  assert.equal(mcpSessionsFor(env).holdsHash(await sha256Hex(REVOKED_TOKEN)), false);
  time.move(1);
  const refused = await mcp(REVOKED_TOKEN);
  assert.equal(refused.status, 401);
  assert.ok(!refused.text.includes(DEV_SECRET));
});

test("a grant revoked through this gateway is refused at once", async () => {
  assert.ok((await mcp(UNPLUGGED_TOKEN)).text.includes(DEV_SECRET));
  assert.equal(mcpSessionsFor(env).holdsHash(await sha256Hex(UNPLUGGED_TOKEN)), true);
  assert.equal(await revokeAnywhere({ env, controlPlane: createControlPlane(env), token: UNPLUGGED_TOKEN, hint: "access", clientId: "some_mcp_client" }), true);
  assert.equal(mcpSessionsFor(env).holdsHash(await sha256Hex(UNPLUGGED_TOKEN)), false);
  const refused = await mcp(UNPLUGGED_TOKEN);
  assert.equal(refused.status, 401);
  assert.ok(!refused.text.includes(DEV_SECRET));
});

test("a token's second /mcp request within ten seconds asks for its session once, and opens its binding again", async () => {
  const paths = await pathsAsked(async () => {
    assert.ok((await mcp(KEPT_TOKEN)).text.includes(DEV_SECRET));
    time.move(5_000);
    assert.ok((await mcp(KEPT_TOKEN)).text.includes(DEV_SECRET));
  });
  assert.equal(countOf(paths, "/gateway/session"), 1, paths.join(", "));
  assert.equal(countOf(paths, "/gateway/binding"), 2, "the binding is opened per request, never kept");
});

test("the key is the token's hash, and the door's kept sessions are a different copy", async () => {
  await mcp(KEPT_TOKEN);
  const sessions = mcpSessionsFor(env);
  assert.equal(sessions.holdsHash(await sha256Hex(KEPT_TOKEN)), true);
  assert.equal(sessions.holdsHash(KEPT_TOKEN), false);
  assert.notEqual(sessions, doorSessionsFor(env));
  assert.equal(doorSessionsFor(env).holdsHash(await sha256Hex(KEPT_TOKEN)), false);
});

test("two tokens never share a session or a binding", async () => {
  const mine = await mcp(KEPT_TOKEN);
  const theirs = await mcp(OTHER_TOKEN);
  assert.ok(mine.text.includes(DEV_SECRET) && !mine.text.includes(EVE_SECRET));
  assert.ok(theirs.text.includes(EVE_SECRET) && !theirs.text.includes(DEV_SECRET));
});

test("a tools/list forgets the kept session, so the next request reads its new listing time", async () => {
  await mcp(KEPT_TOKEN);
  assert.equal(mcpSessionsFor(env).holdsHash(await sha256Hex(KEPT_TOKEN)), true);
  await mcp(KEPT_TOKEN, env, "tools/list");
  assert.equal(mcpSessionsFor(env).holdsHash(await sha256Hex(KEPT_TOKEN)), false);
  const paths = await pathsAsked(() => mcp(KEPT_TOKEN));
  assert.equal(countOf(paths, "/gateway/session"), 1);
});

test("a refusal is never kept", async () => {
  const paths = await pathsAsked(async () => {
    assert.equal((await mcp(NOBODY_TOKEN)).status, 401);
    assert.equal((await mcp(NOBODY_TOKEN)).status, 401);
  });
  assert.equal(countOf(paths, "/gateway/session"), 2);
  assert.equal(mcpSessionsFor(env).holdsHash(await sha256Hex(NOBODY_TOKEN)), false);
});

test("MCP_SESSIONS=off resolves every request", async () => {
  const offEnv = { ...base, MCP_SESSIONS: "off" };
  const paths = await pathsAsked(async () => {
    await mcp(OFF_TOKEN, offEnv);
    await mcp(OFF_TOKEN, offEnv);
  });
  assert.equal(countOf(paths, "/gateway/session"), 2);
  assert.equal(mcpSessionsFor(offEnv).size, 0);
});
