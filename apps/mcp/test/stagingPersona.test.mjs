/**
 * STAGING TEX REACHES ITS ONE PERSONA AND NOTHING ELSE (Billy's condition, 2026-12-03; `src/http/stagingPersona.js`).
 *
 * Every entrypoint Tex's staging Worker binds on production Context refuses any person but the staff test persona
 * `TEX_STAGING_PERSONA` names, and refuses everyone while it is unset. These are the negative checks the switch plan
 * runs live (@supa projects/tex-staging-rethink/about.md), held here first.
 *
 * Sabotage record (2026-12-03; each applied, the named test seen failing, reverted):
 * 1. The door's persona check removed from `serveTexMcp`: "the staging door refuses another person…" fails.
 * 2. `isStagingPersonaSession` not checking the other workspaces a session reaches: "a persona that reaches another
 *    workspace…" fails.
 * 3. `TexTextsStaging` not checking the ask's workspace: "TexTextsStaging opens no session…" fails.
 *
 * Staging limited to the staging test account (staging checks approved by Seyi, 2026-12-05). Sabotage record
 * (2026-12-06; each applied, the named test seen failing, reverted):
 * 4. `isStagingPersonaSession` not reading `texLivePersona`: "a staff member's own token is refused…" fails.
 * 5. `normalizeSession` passing `texLivePersona` through as sent (not `=== true`): "only the control plane's true…"
 *    fails.
 * 7. `resolveSession` not asking for the word on a person object's token: "a person object's session for the test
 *    account carries the control plane's word…" fails.
 * 8. `serveTexMcp` checking the persona's session without `narrowedToPersona`: "the persona's session is narrowed to
 *    its own workspace…" fails.
 * 6. `stagingPersonaCheckFailed` returning null for `not_test_account`: "a refusal names the check that failed…"
 *    fails.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { GatewayStaging, TexMcpStaging, TexTextsStaging } from "../src/index.js";
import { serveTexMcp, TEX_MCP_ACTION_PATH } from "../src/http/texMcpDoor.js";
import { isStagingPersonaSession, narrowedToPersona, stagingPersonaCheckFailed, stagingPersonaOf } from "../src/http/stagingPersona.js";
import { normalizeSession } from "../src/sessionPayload.js";
import { createSessionMethods } from "../src/controlPlane/session.js";
import { TEX_STAGING_DEPLOYMENT } from "../src/context/identity.js";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { withNotesOnObjects } from "./objectHomes.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";

const PERSONA_TOKEN = `cat_staging_persona_${"8".repeat(22)}`;
const OTHER_TOKEN = `cat_staging_other_${"9".repeat(24)}`;
const STAFF_TOKEN = `cat_staging_staff_${"7".repeat(24)}`;
const PERSONA_PINNED_TOKEN = `cat_staging_pinned_${"6".repeat(23)}`;
const S3_ENDPOINT = "https://s3.example-staging-persona.test";
const PERSONA = "user_staging_persona ws_staging_persona";

let restoreS3;
let restoreControlPlane;
let controlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  for (const [workspaceId, slug, bucket] of [["ws_staging_persona", "stagingpersona", "staging-persona"], ["ws_staging_other", "stagingother", "staging-other"], ["ws_staging_staff", "stagingstaff", "staging-staff"]]) {
    controlPlane.addWorkspace(workspaceId, slug, {
      provider: "s3",
      endpoint: S3_ENDPOINT,
      region: "auto",
      bucket,
      accessKeyId: "AKIAEXAMPLEEXAMPLESP",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLESP",
      forcePathStyle: true,
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
      status: "active",
    });
    s3.bucketFor(bucket).set("index.md", { body: "# Synthetic", etag: "p0" });
  }
  await controlPlane.addGrant({ workspaceId: "ws_staging_persona", role: "owner", userId: "user_staging_persona", accessToken: PERSONA_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts", texLivePersona: true });
  // The persona's grant as its person object answers it: it also reaches the workspace every account reaches.
  await controlPlane.addGrant({ workspaceId: "ws_staging_persona", role: "owner", userId: "user_staging_persona", accessToken: PERSONA_PINNED_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts", texLivePersona: true, alsoMemberOf: [{ workspaceId: "ws_staging_other", role: "member" }] });
  // A staff member's own grant: the control plane never calls them the staging test account, whatever the setting says.
  await controlPlane.addGrant({ workspaceId: "ws_staging_staff", role: "owner", userId: "user_staging_staff", accessToken: STAFF_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_staging_other", role: "owner", userId: "user_staging_other", accessToken: OTHER_TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts" });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

const baseEnv = () => withNotesOnObjects(controlPlane, { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET });
const ctx = { waitUntil() {}, passThroughOnException() {} };
const actionRequest = (token) =>
  new Request(`https://context-mcp.binding${TEX_MCP_ACTION_PATH}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_state", arguments: {} } }),
  });

test("the persona setting names one user and one workspace, or nobody", () => {
  assert.deepEqual(stagingPersonaOf({ TEX_STAGING_PERSONA: PERSONA }), { userId: "user_staging_persona", workspaceId: "ws_staging_persona" });
  for (const value of [undefined, "", "user_only", "a b c", "a/b c", 7]) assert.equal(stagingPersonaOf({ TEX_STAGING_PERSONA: value }), null, String(value));
});

test("the staging door refuses another person, and everyone while the persona is unset; it answers the persona", async () => {
  const ran = [];
  const tools = { call: async () => ({ content: [] }), action: async (_params, store) => (ran.push(store.actor.userId), { content: [] }), list: async () => [] };
  const withPersona = { ...baseEnv(), TEX_STAGING_PERSONA: PERSONA };
  assert.equal((await serveTexMcp(actionRequest(OTHER_TOKEN), withPersona, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  assert.equal((await serveTexMcp(actionRequest(PERSONA_TOKEN), baseEnv(), ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  assert.equal((await serveTexMcp(actionRequest(PERSONA_TOKEN), withPersona, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 200);
  assert.deepEqual(ran, ["user_staging_persona"], "only the persona's call ran");
  // Production's door is not narrowed: another person's call runs there as before.
  assert.equal((await serveTexMcp(actionRequest(OTHER_TOKEN), withPersona, ctx, { tools })).status, 200);
  // The entrypoint itself, with no persona set, refuses.
  assert.equal((await TexMcpStaging.fetch(actionRequest(PERSONA_TOKEN), baseEnv(), ctx)).status, 403);
});

test("a persona that reaches another workspace, or acts in another, is not the persona", () => {
  const env = { TEX_STAGING_PERSONA: PERSONA };
  const own = { actorUserId: "user_staging_persona", workspaceId: "ws_staging_persona", workspaces: [{ workspaceId: "ws_staging_persona" }], texLivePersona: true };
  assert.equal(isStagingPersonaSession(own, env), true);
  assert.equal(isStagingPersonaSession({ ...own, workspaces: [...own.workspaces, { workspaceId: "ws_staging_other" }] }, env), false);
  assert.equal(isStagingPersonaSession({ ...own, workspaceId: "ws_staging_other" }, env), false);
  assert.equal(isStagingPersonaSession({ ...own, actorUserId: "user_staging_other" }, env), false);
});

test("TexTextsStaging opens no session for another person's workspace, and hears no voice message", async () => {
  const env = { ...baseEnv(), TEX_STAGING_PERSONA: PERSONA };
  const ask = (personalWorkspaceId, path = "/texts/session") =>
    new Request(`https://context-mcp.binding${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: "+12025550123", personalWorkspaceId }) });
  assert.equal((await TexTextsStaging.fetch(ask("ws_staging_other"), env, ctx)).status, 403);
  assert.equal((await TexTextsStaging.fetch(ask("ws_staging_persona"), baseEnv(), ctx)).status, 403, "unset refuses everyone");
  assert.equal((await TexTextsStaging.fetch(ask("ws_staging_persona", "/texts/hear"), env, ctx)).status, 403);
  // The persona's own ask reaches the session opener (which answers unlinked here: no person object in the test env).
  assert.notEqual((await TexTextsStaging.fetch(ask("ws_staging_persona"), env, ctx)).status, 403);
});

test("GatewayStaging refuses a request with no token, another person's token, and every token while unset", async () => {
  const env = { ...baseEnv(), TEX_STAGING_PERSONA: PERSONA };
  const get = (token) => new Request("https://context-mcp.binding/agent", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {} });
  assert.equal((await GatewayStaging.fetch(get(null), env, ctx)).status, 403);
  assert.equal((await GatewayStaging.fetch(get(OTHER_TOKEN), env, ctx)).status, 403);
  assert.equal((await GatewayStaging.fetch(get(PERSONA_TOKEN), baseEnv(), ctx)).status, 403);
  assert.notEqual((await GatewayStaging.fetch(get(PERSONA_TOKEN), env, ctx)).status, 403, "the persona's own request reaches the gateway");
});

test("a staff member's own token is refused on every staging door, even with the setting naming their ids", async () => {
  // The negative check "a staff member's grant token on staging's door": the setting is pointed at the staff member's
  // own ids (a mistyped or pasted setting), and every door still refuses, because the control plane does not call that
  // account the staging test account.
  const env = { ...baseEnv(), TEX_STAGING_PERSONA: "user_staging_staff ws_staging_staff" };
  const tools = { call: async () => ({ content: [] }), action: async () => ({ content: [] }), list: async () => [] };
  assert.equal((await serveTexMcp(actionRequest(STAFF_TOKEN), env, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  const get = new Request("https://context-mcp.binding/agent", { method: "POST", headers: { Authorization: `Bearer ${STAFF_TOKEN}` } });
  assert.equal((await GatewayStaging.fetch(get, env, ctx)).status, 403);
  // And with the setting naming the test account, the staff token is somebody else's and refused as before.
  const persona = { ...baseEnv(), TEX_STAGING_PERSONA: PERSONA };
  assert.equal((await serveTexMcp(actionRequest(STAFF_TOKEN), persona, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  // Production's door is unchanged for staff.
  assert.equal((await serveTexMcp(actionRequest(STAFF_TOKEN), env, ctx, { tools })).status, 200);
});

test("only the control plane's true makes a session the staging test account", () => {
  const raw = { grantId: "g", clientId: "c", actorUserId: "user_staging_persona", scopes: [], defaultWorkspaceId: "ws_staging_persona", workspaces: [{ workspaceId: "ws_staging_persona", role: "owner" }] };
  assert.equal(normalizeSession({ ...raw, texLivePersona: true }).texLivePersona, true);
  for (const value of [undefined, false, "true", 1, {}]) assert.equal(normalizeSession({ ...raw, texLivePersona: value }).texLivePersona, undefined, String(value));
  const env = { TEX_STAGING_PERSONA: PERSONA };
  const session = { actorUserId: "user_staging_persona", workspaceId: "ws_staging_persona", workspaces: [{ workspaceId: "ws_staging_persona" }] };
  assert.equal(isStagingPersonaSession(session, env), false, "the right ids without the control plane's word");
  assert.equal(isStagingPersonaSession({ ...session, texLivePersona: true }, env), true);
});

test("a refusal names the check that failed, never an id, and the door's 403 carries that word", async () => {
  const env = { TEX_STAGING_PERSONA: PERSONA };
  const own = { actorUserId: "user_staging_persona", workspaceId: "ws_staging_persona", workspaces: [{ workspaceId: "ws_staging_persona" }], texLivePersona: true };
  assert.equal(stagingPersonaCheckFailed(own, env), null);
  assert.equal(stagingPersonaCheckFailed(own, {}), "persona_unset");
  assert.equal(stagingPersonaCheckFailed(null, env), "no_session");
  assert.equal(stagingPersonaCheckFailed({ ...own, actorUserId: "user_staging_other" }, env), "not_persona_user");
  assert.equal(stagingPersonaCheckFailed({ ...own, workspaceId: "ws_staging_other" }, env), "not_persona_workspace");
  assert.equal(stagingPersonaCheckFailed({ ...own, texLivePersona: undefined }, env), "not_test_account");
  assert.equal(stagingPersonaCheckFailed({ ...own, workspaces: [...own.workspaces, { workspaceId: "ws_staging_other" }] }, env), "reaches_other_workspaces");
  const tools = { call: async () => ({ content: [] }), action: async () => ({ content: [] }), list: async () => [] };
  const refused = await serveTexMcp(actionRequest(OTHER_TOKEN), { ...baseEnv(), TEX_STAGING_PERSONA: PERSONA }, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT });
  assert.equal(refused.status, 403);
  const body = await refused.json();
  assert.match(body.error, /^staging_[a-z_]+$/);
  assert.ok(!JSON.stringify(body).includes("user_staging") && !JSON.stringify(body).includes("ws_staging"), JSON.stringify(body));
});

test("a person object's session for the test account carries the control plane's word; nobody else's asks for it", async () => {
  const asked = [];
  const post = async (path, body) => (asked.push([path, body.userId]), { texLivePersona: body.userId === "user_staging_persona" });
  const objectFor = (actorUserId) => () => ({ access: { session: async () => ({ actorUserId, workspaces: [] }) } });
  const token = `cat1.ws_staging_persona.${"a".repeat(43)}`;
  const env = { TEX_STAGING_PERSONA: PERSONA };
  const methods = (actor, withEnv = env, answer = post) => createSessionMethods({ post: answer, required: (v) => v, env: withEnv, sessionObjects: objectFor(actor) });
  assert.equal((await methods("user_staging_persona").resolveSession(token)).texLivePersona, true);
  assert.deepEqual(asked, [["/gateway/staging-persona", "user_staging_persona"]]);
  assert.equal((await methods("user_staging_other").resolveSession(token)).texLivePersona, undefined);
  assert.equal((await methods("user_staging_persona", {}).resolveSession(token)).texLivePersona, undefined, "unset: no word");
  assert.equal(asked.length, 1, "only the persona's own session asked");
  const failing = async () => { throw new Error("unreachable"); };
  assert.equal((await methods("user_staging_persona", env, failing).resolveSession(token)).texLivePersona, undefined, "a failed ask leaves it off");
});

test("the persona's session is narrowed to its own workspace at the staging door; anyone else's is not", async () => {
  const env = { TEX_STAGING_PERSONA: PERSONA };
  const reach = [{ workspaceId: "ws_staging_persona" }, { workspaceId: "ws_staging_other" }];
  const own = { actorUserId: "user_staging_persona", workspaceId: "ws_staging_persona", workspaces: [...reach], texLivePersona: true };
  assert.deepEqual(narrowedToPersona(own, env).workspaces, [{ workspaceId: "ws_staging_persona" }]);
  const other = { actorUserId: "user_staging_other", workspaceId: "ws_staging_persona", workspaces: [...reach] };
  assert.equal(narrowedToPersona(other, env).workspaces.length, 2, "another person's session is left for the check to refuse");
  assert.equal(narrowedToPersona({ ...own, workspaces: [...reach] }, {}).workspaces.length, 2, "unset narrows nothing");
  // Through the door: the persona's call runs, and reaches its own workspace alone.
  const seen = [];
  const tools = { call: async () => ({ content: [] }), action: async (_params, store) => (seen.push(store.contexts), { content: [] }), list: async () => [] };
  const response = await serveTexMcp(actionRequest(PERSONA_PINNED_TOKEN), { ...baseEnv(), ...env }, ctx, { tools, deployment: TEX_STAGING_DEPLOYMENT });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(seen.flat().map((entry) => entry.name), ["@stagingpersona"]);
  assert.ok(!JSON.stringify(seen).includes("ws_staging_other") && !JSON.stringify(seen).includes("stagingother"), JSON.stringify(seen));
});
