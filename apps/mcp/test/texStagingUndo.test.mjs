/**
 * TEX STAGING'S WRITES, STAMPED AND UNDONE (the Tex staging rethink, 2026-12-03).
 *
 * Tex's staging Worker binds the `TexMcpStaging` entrypoint (`src/index.js`): every call through it acts with an actor
 * stamped `deployment: "tex-staging"` (`context/identity.js` `stampedActor`), and every change it records carries the
 * stamp in the workspace's audit trail (`activity/record.js`). The stamp comes from the entrypoint alone: nothing in a
 * call sets it, and the production entrypoint never carries it. `tex_staging_undo { since }`
 * (`tools/texStagingUndo.js`) reads the trail and puts back each note staging changed since then, leaving alone any a
 * person changed since, and any staging made.
 *
 * Sabotage record (2026-12-03; each applied, the named test seen failing, reverted):
 * 1. `TexMcpStaging` calling `serveTexMcp` without `deployment`: "the staging entrypoint passes its stamp…" fails.
 * 2. `recordChange` not copying `deployment` to the entry: "a change staging makes is recorded…" fails.
 * 3. The undo not skipping a note someone else changed since: "a person's edit after the time…" fails.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp, TexMcpStaging } from "../src/index.js";
import { TEX_MCP_ACTION_PATH, TEX_MCP_CALL_PATH } from "../src/http/texMcpDoor.js";
import { TEX_STAGING_DEPLOYMENT, stampedActor } from "../src/context/identity.js";
import { recordChange } from "../src/activity/record.js";
import { callTool } from "../src/tools/dispatch.js";
import { texStagingUndo } from "../src/tools/texStagingUndo.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { loadPrivacyState } from "../src/privacy/state.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { AUDIT_PREFIX } from "../../../packages/shared/src/storageLayout.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { withNotesOnObjects } from "./objectHomes.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";

const TOKEN = `cat_texmcp_staging_${"7".repeat(22)}`;
const S3_ENDPOINT = "https://s3.example-texmcp-staging.test";

let restoreS3;
let restoreControlPlane;
let controlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  controlPlane.addWorkspace("ws_texmcp_staging", "texmcpstaging", {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket: "texmcp-staging",
    accessKeyId: "AKIAEXAMPLEEXAMPLETS",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETS",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  });
  s3.bucketFor("texmcp-staging").set("index.md", { body: "# Staging", etag: "s0" });
  await controlPlane.addGrant({ workspaceId: "ws_texmcp_staging", role: "owner", userId: "user_texmcp_staging", accessToken: TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts", texLivePersona: true });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

/** A request to an entrypoint on `path`, the env carrying a dispatcher that keeps the actor each call ran as. */
async function actorThrough(entrypoint, path, body) {
  const env = withNotesOnObjects(controlPlane, { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET });
  const response = await entrypoint.fetch(
    new Request(`https://context-mcp.binding${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Tex-Deployment": "tex-staging" },
      body: JSON.stringify(body),
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
  );
  return response;
}

test("the staging entrypoint stamps its actor tex-staging, and the production one never does, whatever the call says", async () => {
  // The tool answers with the actor it ran as; a call that names a deployment in its arguments or _meta changes nothing.
  const body = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "tex_state", arguments: { deployment: "tex-staging" }, _meta: { deployment: "tex-staging" } },
  };
  const seen = [];
  const { serveTexMcp } = await import("../src/http/texMcpDoor.js");
  const tools = { call: async () => ({ content: [] }), action: async (_p, store) => (seen.push(store.actor), { content: [] }), list: async () => [] };
  const env = withNotesOnObjects(controlPlane, { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, TEX_STAGING_PERSONA: "user_texmcp_staging ws_texmcp_staging" });
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const request = () =>
    new Request(`https://context-mcp.binding${TEX_MCP_ACTION_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await serveTexMcp(request(), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT });
  await serveTexMcp(request(), env, ctx, { tools });
  await serveTexMcp(request(), env, ctx, { tools, deployment: "something-else" });
  assert.equal(seen.length, 3);
  assert.equal(seen[0].deployment, "tex-staging");
  assert.equal(seen[0].userId, "user_texmcp_staging");
  assert.equal(seen[1].deployment, undefined);
  assert.equal(seen[2].deployment, undefined, "only the one staging name is ever stamped");

  // The entrypoints themselves: the staging one answers on the door's paths, as the production one does.
  for (const entrypoint of [TexMcp, TexMcpStaging]) {
    const response = await actorThrough(entrypoint, TEX_MCP_CALL_PATH, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    assert.notEqual(response.status, 404);
    assert.notEqual(response.status, 500);
  }
  assert.equal((await actorThrough(TexMcpStaging, "/elsewhere", {})).status, 404);
});

test("the staging entrypoint passes its stamp to serveTexMcp", async () => {
  // Read from the source, so a refactor that drops the option is caught without a live binding.
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const block = source.slice(source.indexOf("export const TexMcpStaging"), source.indexOf("const gatewayWorker"));
  assert.match(block, /serveTexMcp\(request, env, ctx, \{ deployment: TEX_STAGING_DEPLOYMENT \}\)/);
});

/** The suite's memory store, able to keep a note's editing history (conditional creates), as R2 is. */
function collaborativeStore() {
  const raw = createMemoryStore();
  const put = raw.put.bind(raw);
  raw.capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
  raw.put = async (key, value, options) => {
    if (options?.onlyIf?.absent && (await raw.get(key))) return null;
    return put(key, value, options);
  };
  return raw;
}

const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] };
const PERSON = { workspaceId: "ws_undo", userId: "user_undo", clientId: "context_console" };
const STAGING = stampedActor({ workspaceId: "ws_undo", userId: "user_undo", clientId: "context_texts" }, TEX_STAGING_DEPLOYMENT);
const PROD = { workspaceId: "ws_undo", userId: "user_undo", clientId: "context_texts" };

const text = (result) => result.content.map((part) => part.text).join("");
const tick = () => new Promise((resolve) => setTimeout(resolve, 15));

async function storeWith(notes) {
  const raw = collaborativeStore();
  for (const [key, body] of Object.entries(notes)) await raw.put(key, body);
  return withPrivacyAuthority(withServedTree(raw), { rules: RULES });
}

async function writeAs(store, actor, path, content, scope = "team") {
  store.actor = actor;
  const read = await callTool("read_note", { path }, store, scope);
  const etag = read.isError ? undefined : /^etag: (\S+)$/m.exec(text(read))?.[1];
  const written = await callTool("write_note", { path, content, replace: "whole", ...(etag ? { expected_etag: etag } : {}) }, store, scope);
  assert.notEqual(written.isError, true, text(written));
  await tick();
}

async function bodyNow(store, path) {
  const read = await callTool("read_note", { path }, store, "team");
  if (read.isError) return null;
  return text(read).slice(text(read).indexOf("\n\n") + 2);
}

async function auditEntries(store) {
  const listed = await store.list({ prefix: AUDIT_PREFIX });
  const entries = [];
  for (const object of listed.objects) entries.push(JSON.parse(await (await store.get(object.key)).text()));
  return entries;
}

test("a change staging makes is recorded tex-staging, and one made any other way is not", async () => {
  const store = await storeWith({});
  store.actor = STAGING;
  await recordChange(store, "update_note", "team", ["projects/a.md"], {});
  store.actor = PROD;
  await recordChange(store, "update_note", "team", ["projects/b.md"], {});
  const entries = await auditEntries(store);
  const byPath = Object.fromEntries(entries.map((entry) => [entry.paths[0], entry]));
  assert.equal(byPath["projects/a.md"].deployment, "tex-staging");
  assert.equal(byPath["projects/b.md"].deployment, undefined);
});

test("tex_staging_undo puts back the notes staging changed since the time, and leaves a person's edit and staging's new note", async () => {
  const store = await storeWith({});
  await writeAs(store, PERSON, "projects/plan.md", "# Plan\n\n- the person's own line\n");
  await writeAs(store, PERSON, "projects/edited.md", "# Edited\n\n- before\n");
  await writeAs(store, PERSON, "projects/prod.md", "# Prod\n\n- before\n");
  const since = new Date().toISOString();
  await tick();
  await writeAs(store, STAGING, "projects/plan.md", "# Plan\n\n- staging wiped it\n");
  await writeAs(store, STAGING, "projects/new.md", "# New\n\n- staging made this\n");
  await writeAs(store, STAGING, "projects/edited.md", "# Edited\n\n- staging's change\n");
  await writeAs(store, PERSON, "projects/edited.md", "# Edited\n\n- staging's change\n- and the person's after it\n");
  await writeAs(store, PROD, "projects/prod.md", "# Prod\n\n- production Tex's change\n");

  store.actor = PERSON;
  const result = await texStagingUndo({ since }, store, { callTool: (name, args) => callTool(name, args, store, "team") });
  assert.notEqual(result.isError, true, text(result));
  const said = text(result);

  assert.equal(await bodyNow(store, "projects/plan.md"), "# Plan\n\n- the person's own line\n", said);
  assert.match(said, /projects\/plan\.md: restored to /);
  assert.equal(await bodyNow(store, "projects/new.md"), "# New\n\n- staging made this\n", "a note staging made is listed, not removed");
  assert.match(said, /projects\/new\.md: made by staging since then/);
  assert.equal(await bodyNow(store, "projects/edited.md"), "# Edited\n\n- staging's change\n- and the person's after it\n");
  assert.match(said, /projects\/edited\.md: changed by someone else since then/);
  assert.equal(await bodyNow(store, "projects/prod.md"), "# Prod\n\n- production Tex's change\n", "production Tex's writes are not staging's");
  assert.doesNotMatch(said, /prod\.md/);
});

test("a person's edit after the time is never thrown away, even when staging wrote the note after it", async () => {
  const store = await storeWith({});
  await writeAs(store, PERSON, "projects/x.md", "# X\n\n- one\n");
  const since = new Date().toISOString();
  await tick();
  await writeAs(store, PERSON, "projects/x.md", "# X\n\n- one\n- two, the person's\n");
  await writeAs(store, STAGING, "projects/x.md", "# X\n\n- staging\n");
  store.actor = PERSON;
  const result = await texStagingUndo({ since }, store, { callTool: (name, args) => callTool(name, args, store, "team") });
  assert.equal(await bodyNow(store, "projects/x.md"), "# X\n\n- staging\n");
  assert.match(text(result), /projects\/x\.md: changed by someone else since then/);
});

test("tex_staging_undo refuses a time it cannot read, one in the future and one more than 30 days back", async () => {
  const store = await storeWith({});
  const call = (since) => texStagingUndo({ since }, store, { callTool: () => assert.fail("nothing is written") });
  assert.equal((await call(undefined)).isError, true);
  assert.equal((await call("yesterday")).isError, true);
  assert.equal((await call(new Date(Date.now() + 60_000).toISOString())).isError, true);
  assert.equal((await call(new Date(Date.now() - 31 * 24 * 60 * 60_000).toISOString())).isError, true);
});

test("at team scope, tex_staging_undo names and restores only the writes this session may see", async () => {
  const store = await storeWith({});
  await writeAs(store, PERSON, "projects/plan.md", "# Plan\n\n- the person's own line\n");
  await writeAs(store, PERSON, "vault/secret.md", "# Secret\n\n- the person's private line\n", "private");
  const since = new Date().toISOString();
  await tick();
  await writeAs(store, STAGING, "projects/plan.md", "# Plan\n\n- staging wiped it\n");
  await writeAs(store, STAGING, "vault/secret.md", "# Secret\n\n- staging wiped the private note\n", "private");

  store.actor = PERSON;
  const { rules, overrides } = await loadPrivacyState(store);
  const callTeam = (name, args) => callTool(name, args, store, "team");
  const result = await texStagingUndo({ since }, store, { callTool: callTeam, privacy: { scope: "team", rules, overrides } });
  assert.notEqual(result.isError, true, text(result));
  const said = text(result);
  assert.doesNotMatch(said, /secret/i, "a private path is named to no team session");
  assert.match(said, /1 audit records not shown at this access level\./);
  assert.equal(await bodyNow(store, "projects/plan.md"), "# Plan\n\n- the person's own line\n", "the team note is still put back");

  // Not restored: the private note's staged write is still there, read at the scope that may see it.
  const privateRead = await callTool("read_note", { path: "vault/secret.md" }, store, "private");
  assert.match(text(privateRead), /staging wiped the private note/);

  // With no privacy passed, the default is team scope with no rules: only the records a team session may see.
  const bare = text(await texStagingUndo({ since }, store, { callTool: callTeam }));
  assert.doesNotMatch(bare, /secret/i);
});
