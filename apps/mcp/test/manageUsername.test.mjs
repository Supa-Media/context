/**
 * `manage` action `username` (`tools/username.js`): the person changes their own username from their own chat with Tex
 * (Sayo, 2026-12-08, through Billy). Through the worker, against the stub control plane, which answers as the real
 * route does (`apps/convex/__tests__/accountName.test.ts` proves the real route and `changeUsername`); and the tool
 * directly, for the refusals it makes before the control plane is asked.
 *
 * Sabotage (temporary local edits, reverted; failures measured):
 *   `irreversibleOf` answering null for manage_username (a change runs without a yes)   2
 *   `toolManageUsername` changing without `session.egress.approved`                      1
 *   `toolManageUsername` skipping its group-chat check                                   1
 *   `toolManageUsername` skipping its untrusted-turn check                               1
 *   `usernameHoldFacts` holding a change the control plane would refuse                  2
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { toolManageUsername } from "../src/tools/username.js";
import { irreversibleOf } from "../src/tools/irreversible.js";
import { MACHINE_RUN_REFUSED_TOOLS } from "../src/tools/machineRun.js";
import { HOME_ONLY_REFUSED } from "../src/http/texMcpHomeOnly.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { isHeld, releaseNewest } from "./egressApproval.mjs";
import { BUILTIN_ALLOWED } from "./agentModelFixture.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-manage-username.test";
const TEXTS = `cat_username_texts_${"0".repeat(22)}`;
const CONSOLE = `cat_username_console_${"0".repeat(20)}`;
const OTHER = `cat_username_other_${"0".repeat(22)}`;
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function binding(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEUN",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEUN",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

async function call(token, name, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
    ctx,
  );
  const body = JSON.parse(await response.text());
  await settle();
  return { text: body?.result?.content?.[0]?.text || body?.error?.message || "", isError: body?.result?.isError === true || !!body?.error };
}

const username = (token, args) => call(token, "manage", { action: "username", args });

let controlPlane;
let restoreS3;
let restoreControlPlane;
let previousFetch;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  previousFetch = globalThis.fetch;
  controlPlane.addWorkspace("ws_home", "homer", binding("un-home"));
  controlPlane.addWorkspace("ws_bart", "bart", binding("un-bart"));
  for (const [accessToken, clientId] of [
    [TEXTS, "context_texts"],
    [CONSOLE, "context_console"],
    [OTHER, "mcp_test_client"],
  ]) {
    await controlPlane.addGrant({ workspaceId: "ws_home", userId: "user_homer", accessToken, clientId, scopes: ["context:read", "context:write", "context:private"] });
  }
  controlPlane.setBuiltinVerdict("ws_home", BUILTIN_ALLOWED);
});
after(() => {
  if (previousFetch) globalThis.fetch = previousFetch;
  restoreControlPlane?.();
  restoreS3?.();
});

const changes = () => controlPlane.workspaceSetupCalls.filter((entry) => entry.path === "/gateway/account/name" && entry.username !== undefined);

test("a dry run says what would change, changes nothing, and is never held", async () => {
  const before = changes().length;
  const answer = await username(TEXTS, { new: "homer-s", dry_run: true });
  assert.equal(isHeld({ isError: answer.isError, content: [{ text: answer.text }] }), false, answer.text);
  assert.match(answer.text, /Dry run, nothing changed: @homer would become @homer-s/);
  assert.equal(changes().length, before);
});

test("a change waits for the person's yes, which names the old name, the new one and the changes left", async () => {
  const before = changes().length;
  const held = await username(TEXTS, { new: "@Homer-S" });
  assert.equal(isHeld({ isError: held.isError, content: [{ text: held.text }] }), true, held.text);
  assert.match(held.text, /from @homer to @homer-s; @homer stays theirs and keeps working, and 1 change left after this/);
  assert.match(held.text, /twice in a lifetime/);
  assert.equal(changes().length, before, "nothing changed before the yes");
  // Approved in the app, the replay runs on the app's own grant, which the control plane never lets change a username:
  // a change by text is settled by a texted yes (`tex_asks` settle), on the grant the text came with.
  assert.equal(await releaseNewest(env, CONSOLE), true);
  assert.equal(controlPlane.usernameStates.get("user_homer"), undefined, "the app's grant changed nothing");
});

test("a taken or reserved name is refused in words, never held, and nothing changes", async () => {
  const before = changes().length;
  for (const wanted of ["bart", "workspace"]) {
    const answer = await username(TEXTS, { new: wanted });
    assert.equal(answer.isError, true);
    assert.equal(isHeld({ isError: answer.isError, content: [{ text: answer.text }] }), false, answer.text);
    assert.match(answer.text, /Not changed: That name is (taken|reserved)/);
  }
  assert.equal(changes().length, before);
});

test("a third change is refused in words, never held, and nothing changes", async () => {
  controlPlane.usernameStates.set("user_homer", { username: "homer-j", formerNames: ["homer", "homer-s"], changes: 2 });
  const before = changes().length;
  const third = await username(TEXTS, { new: "homer-x" });
  assert.equal(third.isError, true);
  assert.equal(isHeld({ isError: third.isError, content: [{ text: third.text }] }), false, third.text);
  assert.match(third.text, /Not changed: A username can be changed 2 times/);
  assert.equal(changes().length, before);
  controlPlane.usernameStates.delete("user_homer");
});

test("another client's grant is told to use the app, and nothing changes", async () => {
  const before = changes().length;
  const answer = await username(OTHER, { new: "homer-y", dry_run: true });
  assert.equal(answer.isError, true);
  assert.match(answer.text, /only from the person's own chat with Tex/);
  assert.equal(changes().length, before);
});

/** The tool directly, for its own refusals: a store whose control plane counts what reached it. */
function directStore() {
  const asked = [];
  return {
    asked,
    store: {
      workspaceSetup: {
        username: async (request) => {
          asked.push(request);
          return request.username !== undefined
            ? { status: "done", username: { username: request.username, formerNames: ["homer"], changesLeft: 1 } }
            : { status: "done", name: null, username: { state: { username: "homer", formerNames: [], changesLeft: 2 }, wanted: request.check, refusal: null } };
        },
      },
    },
  };
}

test("a group chat never changes a username, and the control plane is never asked", async () => {
  const { store, asked } = directStore();
  const session = { actorClientId: "context_texts_group", egress: { approved: true } };
  const answer = await toolManageUsername(store, { new: "homer-s" }, session);
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /never from a group chat/);
  assert.equal(asked.length, 0);
});

test("an untrusted turn never changes a username, even approved; a dry run still answers", async () => {
  const { store, asked } = directStore();
  const session = { actorClientId: "context_texts", egress: { approved: true, ledger: { untrusted: true } } };
  const answer = await toolManageUsername(store, { new: "homer-s" }, session);
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /read something untrusted/);
  assert.equal(asked.length, 0);
  const dry = await toolManageUsername(store, { new: "homer-s", dry_run: true }, session);
  assert.notEqual(dry.isError, true);
  assert.equal(asked.some((request) => request.username !== undefined), false);
});

test("a change that reaches the tool without the yes changes nothing", async () => {
  const { store, asked } = directStore();
  const answer = await toolManageUsername(store, { new: "homer-s" }, { actorClientId: "context_texts", egress: {} });
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /waits for the person's yes/);
  assert.equal(asked.some((request) => request.username !== undefined), false);
  const approved = await toolManageUsername(store, { new: "homer-s" }, { actorClientId: "context_texts", egress: { approved: true } });
  assert.match(approved.content[0].text, /Their username is now @homer-s\. @homer stays theirs/);
});

test("the hold is the gate's, never the model's: a dry run is never held, a change always is", () => {
  assert.equal(irreversibleOf("manage_username", { new: "homer-s", dry_run: true }, { username: { current: "homer", wanted: "homer-s", left: 1 } }), null);
  const held = irreversibleOf("manage_username", { new: "homer-s" }, { username: { wanted: "homer-s" } });
  assert.equal(held.permanent, true);
  assert.match(held.summary, /change their username to @homer-s/);
});

test("machine runs and home-only chats never reach it", () => {
  assert.equal(MACHINE_RUN_REFUSED_TOOLS.has("manage_username"), true);
  assert.equal(HOME_ONLY_REFUSED.includes("manage_username"), true);
});
