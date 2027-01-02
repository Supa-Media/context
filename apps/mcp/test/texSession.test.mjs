/**
 * `tex_session` (`src/tools/texSession.js`): the session a texted turn run in Tex's own Worker runs on, answered by
 * Context through the Tex service's door for the call's own token (the requests are Tex's Worker's, as
 * `test/recordedDoor.mjs` sends them). These are the attacks: another person's token learns only its own session; an argument naming another
 * workspace is refused; no token, a token nobody holds and a grant that is not a texting one are refused; through
 * `/mcp` it is an unknown tool; and the session the answer carries reaches
 * exactly the contexts the gateway's own session for that token reaches, and carries no token in its data.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `texSessionAction` answering any client's grant (the `TURN_CLIENTS` check removed): "a grant that is not a
 *    texting one is refused" fails.
 * 2. `texSessionAction` taking `args.workspaceId` over the session's: "an argument naming another workspace is
 *    refused" fails.
 * 3. `HEARTBEAT_CLIENT_ID` left out of `TURN_CLIENTS`: "a check-in's grant learns its own session" fails (its answer is
 *    a refusal); answering it for any client is sabotage 1.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker, { TexMcp } from "../src/index.js";
import { resolveSession } from "../src/session.js";
import { createControlPlane } from "../src/controlPlane.js";
import { actorFor, contextsFor } from "../../../packages/shared/src/texContract/identity.cjs";
import { doorCall, DoorError } from "./recordedDoor.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-tex-session.test";
const DEV_TOKEN = `cat_texsess_dev_${"0".repeat(24)}`;
const EVE_TOKEN = `cat_texsess_eve_${"1".repeat(24)}`;
const NOBODY_TOKEN = `cat_texsess_nobody_${"2".repeat(21)}`;
const CLIENT_TOKEN = `cat_texsess_cli_${"3".repeat(24)}`;
const LOOK_TOKEN = `cat_texsess_look_${"4".repeat(23)}`;
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLETS",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETS",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

/** The `CONTEXT_MCP` binding as Tex's Worker holds it: every request handed to the gateway's `TexMcp` entrypoint. */
function binding() {
  return {
    async fetch(request) {
      const { ctx, settle } = createWorkerCtx();
      const response = await TexMcp.fetch(request, env, ctx);
      await settle();
      return response;
    },
  };
}

const ask = (token, args = {}) => doorCall(binding(), token, { name: "tex_session", arguments: args }, { action: true });

let restoreS3;
let restoreControlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_texsess_dev", "texsessdev", storage("texsess-dev"));
  controlPlane.addWorkspace("ws_texsess_eve", "texsesseve", storage("texsess-eve"));
  controlPlane.addWorkspace("ws_texsess_team", "texsessteam", storage("texsess-team"), { kind: "shared" });
  for (const bucket of ["texsess-dev", "texsess-eve", "texsess-team"]) s3.bucketFor(bucket).set("index.md", { body: "# Home", etag: "i0" });
  const scopes = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_texsess_dev", role: "owner", userId: "user_texsess_dev", accessToken: DEV_TOKEN, scopes, clientId: "context_texts", alsoMemberOf: [{ workspaceId: "ws_texsess_team", role: "member" }] });
  await controlPlane.addGrant({ workspaceId: "ws_texsess_eve", role: "owner", userId: "user_texsess_eve", accessToken: EVE_TOKEN, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texsess_dev", role: "owner", userId: "user_texsess_dev", accessToken: CLIENT_TOKEN, scopes, clientId: "mcp_some_client" });
  await controlPlane.addGrant({ workspaceId: "ws_texsess_eve", role: "owner", userId: "user_texsess_eve", accessToken: LOOK_TOKEN, scopes, clientId: "context_heartbeat" });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

test("the door answers the token's own session, as data, with no token in it", async () => {
  const result = await ask(DEV_TOKEN);
  assert.notEqual(result.isError, true, JSON.stringify(result).slice(0, 300));
  const facts = result.structuredContent;
  assert.equal(facts.session.workspaceId, "ws_texsess_dev");
  assert.equal(facts.session.actorUserId, "user_texsess_dev");
  assert.equal(facts.session.actorClientId, "context_texts");
  assert.ok(Array.isArray(facts.session.grantedGroups));
  assert.deepEqual(facts.session.workspaces.map((entry) => entry.workspaceId).sort(), ["ws_texsess_dev", "ws_texsess_team"]);
  assert.equal(facts.textsCleared, true, "the owner of a personal workspace on a private grant may read their texts");
  assert.equal(facts.searchSettings?.everywhere, true, "the deployment's search settings, as the door's store carries them");
  assert.equal(facts.readsAsChat, false, "Context's own answer: a person's texting grant reads more than a chat's home");
  assert.ok(!JSON.stringify(result).includes(DEV_TOKEN), "the token is never in the answer");
});

test("another person's token learns only its own session, never Dev's", async () => {
  const facts = (await ask(EVE_TOKEN)).structuredContent;
  assert.equal(facts.session.workspaceId, "ws_texsess_eve");
  assert.equal(facts.session.actorUserId, "user_texsess_eve");
  const text = JSON.stringify(facts);
  for (const dev of ["ws_texsess_dev", "user_texsess_dev", "texsessdev", "ws_texsess_team"]) assert.ok(!text.includes(dev), dev);
});

test("an argument naming another workspace is refused, and answers nothing of it", async () => {
  for (const args of [{ workspaceId: "ws_texsess_dev" }, { context: "@texsessdev" }, { token: DEV_TOKEN }]) {
    const result = await ask(EVE_TOKEN, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.ok(!JSON.stringify(result).includes("ws_texsess_dev"));
  }
});

test("no token, a token nobody holds, and a grant that is not a texting one are refused", async () => {
  await assert.rejects(ask(""), (error) => error instanceof DoorError && error.status === 401);
  await assert.rejects(ask(NOBODY_TOKEN), (error) => error instanceof DoorError && error.status === 401);
  const other = await ask(CLIENT_TOKEN);
  assert.equal(other.isError, true);
  assert.equal(other.structuredContent, undefined);
});

test("through /mcp it is an unknown tool: only Tex's binding reaches the action", async () => {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${DEV_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_session", arguments: {} } }),
    }),
    env,
    ctx,
  );
  const answer = JSON.parse(await response.text());
  await settle();
  assert.ok(answer.error || answer.result?.isError === true, JSON.stringify(answer).slice(0, 200));
  assert.ok(!JSON.stringify(answer).includes("user_texsess_dev"));
});

test("the session the answer carries reaches exactly what the gateway's own session for that token reaches", async () => {
  const answered = (await ask(DEV_TOKEN)).structuredContent;
  const own = await resolveSession(DEV_TOKEN, null, createControlPlane(env));
  assert.deepEqual(contextsFor(answered.session), contextsFor(own));
  assert.deepEqual(actorFor(answered.session), actorFor(own));
  assert.deepEqual([...answered.session.grantedGroups], [...own.grantedGroups]);
  assert.ok(!JSON.stringify(answered).includes(DEV_TOKEN), "the token stays out of the answer");
  assert.equal(answered.textsCleared, true);
});

test("a check-in's grant learns its own session, never another workspace's, and names none", async () => {
  // The look run in Tex's Worker runs on what this answers.
  const result = await ask(LOOK_TOKEN);
  assert.notEqual(result.isError, true, JSON.stringify(result).slice(0, 300));
  const facts = result.structuredContent;
  assert.equal(facts.session.workspaceId, "ws_texsess_eve");
  assert.equal(facts.session.actorClientId, "context_heartbeat");
  const text = JSON.stringify(result);
  for (const dev of ["ws_texsess_dev", "user_texsess_dev", "texsessdev", "ws_texsess_team", LOOK_TOKEN]) assert.ok(!text.includes(dev), dev);
  const named = await ask(LOOK_TOKEN, { workspaceId: "ws_texsess_dev" });
  assert.equal(named.isError, true);
  assert.ok(!JSON.stringify(named).includes("ws_texsess_dev"));
});
