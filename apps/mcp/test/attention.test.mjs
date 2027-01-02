import { notesOnObjects } from "./objectHomes.mjs";
/**
 * GETTING THE PERSON'S ATTENTION, CONTEXT'S SIDE (owner, 2026-10-17): the
 * `notify_me` tool (`send` action `notify`, `src/tools/attention.js`) is offered
 * to the owner's own connection only, refuses an editor and bad input before
 * the control plane is asked, asks the control plane with the connection's own
 * token, logs every ping in `tex/attention/<day>.md`, and holds one the
 * person's `tex/attention.md` says not to text. Texting what is waiting is
 * Tex's check-in and is checked on Tex's side.
 */
/*
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted (2026-10-17).
 *
 *   `heldBecause` letting every urgency through
 *     -> "an fyi under the default tolerance is held: logged, counted nowhere" fails
 *   `toolNotifyMe` not refusing below the private tier
 *     -> "an editor's connection is refused before the control plane is asked" fails
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import worker from "../src/index.js";
import { attentionPath } from "../../../packages/shared/src/texContract/attention.cjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs"; 
import { fullToolList } from "./fullToolList.mjs";
import { texStoreNamespace, withAgentHome } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-attention.test";
const TOKEN_OWNER = `cat_attention_owner_${"0".repeat(20)}`;
const TOKEN_EDITOR = `cat_attention_editor_${"0".repeat(19)}`;
const tex = texStoreNamespace();
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: tex.namespace, GATEWAY_SECRET };

async function rpc(token, method, params) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    env,
    ctx,
  );
  const body = JSON.parse(await response.text());
  await settle();
  return body?.result;
}

async function notify(token, args) {
  const result = await rpc(token, "tools/call", { name: "send", arguments: { action: "notify", args } });
  return { text: result?.content?.[0]?.text || "", isError: result?.isError === true };
}

let controlPlane;
let bucket;
let restoreS3;
let restoreControlPlane;
const log = () => bucket.get(attentionPath(Date.now(), "UTC"))?.body ?? "";

before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.addWorkspace("ws_attention", "pinged", {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket: "attention-bucket",
    accessKeyId: "AKIAEXAMPLEEXAMPLEAT",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEAT",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  });
  bucket = withAgentHome(s3.bucketFor("attention-bucket"), tex, "ws_attention"); // the bookkeeping is the person's object's (`texStoreFixture.mjs`)
  bucket.set("index.md", { body: "# Front page", etag: "i0" });
  const owner = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_attention", role: "owner", userId: "user_pinged", accessToken: TOKEN_OWNER, scopes: owner, clientId: "mcp_client_attention", clientName: "Claude Code" });
  await controlPlane.addGrant({ workspaceId: "ws_attention", role: "editor", userId: "user_guest", accessToken: TOKEN_EDITOR, scopes: ["context:read", "context:write"], clientId: "mcp_client_attention_editor" });
  controlPlane.serveTreesFrom(env, { s3 });
  notesOnObjects(controlPlane, env);
});
beforeEach(() => {
  controlPlane.dreams.attention.asks.length = 0;
  controlPlane.dreams.attention.state.answer = null;
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

test("it is offered to the owner's connection only", async () => {
  assert.ok((await fullToolList(env, TOKEN_OWNER)).some((tool) => tool.name === "notify_me"));
  assert.ok(!(await fullToolList(env, TOKEN_EDITOR)).some((tool) => tool.name === "notify_me"));
});

test("an editor's connection is refused before the control plane is asked", async () => {
  const answer = await notify(TOKEN_EDITOR, { message: "Ship it.", urgency: "asked" });
  assert.equal(answer.isError, true);
  assert.match(answer.text, /only the person themselves/i);
  assert.equal(controlPlane.calls.filter((entry) => entry.path === "/gateway/attention/ask").length, 0);
});

test("a bad message or urgency is refused, and nothing is asked", async () => {
  for (const args of [{ message: "", urgency: "asked" }, { message: "x".repeat(301), urgency: "asked" }, { message: "Hi", urgency: "now!" }]) {
    const answer = await notify(TOKEN_OWNER, args);
    assert.equal(answer.isError, true, JSON.stringify(args));
  }
  assert.equal(controlPlane.dreams.attention.asks.length, 0);
});

test("an asked-for ping is accepted, asked for with the connection's own token, and logged as waiting", async () => {
  const answer = await notify(TOKEN_OWNER, { message: "The attention agent is in production.", urgency: "asked", why: "You asked to hear when it shipped." });
  assert.equal(answer.isError, false, answer.text);
  assert.match(answer.text, /^Accepted/);
  assert.deepEqual(controlPlane.dreams.attention.asks, [
    { accessToken: TOKEN_OWNER, workspaceId: "ws_attention", userId: "user_pinged", urgency: "asked", deliver: true },
  ]);
  assert.match(log(), /^# Agents asking for your attention,/);
  assert.match(log(), /^## \d{1,2}:\d{2} [ap]m · Claude Code$/m, "the log says which agent asked");
  assert.match(log(), /\*\*Ping:\*\* p_[0-9a-f]{12} · asked · waiting\n\*\*Message:\*\* The attention agent is in production\.\n\*\*Why:\*\* You asked to hear/);
});

test("an fyi under the default tolerance is held: logged, counted nowhere", async () => {
  const answer = await notify(TOKEN_OWNER, { message: "Tests pass on the branch.", urgency: "fyi" });
  assert.equal(answer.isError, false, answer.text);
  assert.match(answer.text, /^Held, not texted: their tolerance is strict/);
  assert.equal(controlPlane.dreams.attention.asks.at(-1)?.deliver, false);
  assert.match(log(), /· fyi · held: strict\n\*\*Message:\*\* Tests pass on the branch\./);
});

test("over the day's limit it is refused, logged as not sent", async () => {
  controlPlane.dreams.attention.state.answer = { status: "limit", timeZone: "UTC" };
  const answer = await notify(TOKEN_OWNER, { message: "Another one.", urgency: "asked" });
  assert.equal(answer.isError, true);
  assert.match(answer.text, /used up/);
  assert.match(log(), /· asked · not sent: daily limit\n\*\*Message:\*\* Another one\./);
});

test("someone with no linked phone is told so, and nothing is logged", async () => {
  controlPlane.dreams.attention.state.answer = { status: "not_texting" };
  const before = log();
  const answer = await notify(TOKEN_OWNER, { message: "Hello?", urgency: "asked" });
  assert.equal(answer.isError, true);
  assert.match(answer.text, /linked a phone/);
  assert.equal(log(), before);
});

test("a ping waiting when they pause is held as paused, and not asked for", async () => {
  bucket.set("tex/attention.md", { body: "---\npaused: true\n---\n", etag: "a1" });
  const answer = await notify(TOKEN_OWNER, { message: "Staging is down.", urgency: "emergency" });
  assert.equal(answer.isError, false, answer.text);
  assert.match(answer.text, /^Held, not texted: they have paused pings/);
  assert.equal(controlPlane.dreams.attention.asks.at(-1)?.deliver, false);
  assert.match(log(), /· emergency · paused\n\*\*Message:\*\* Staging is down\./);
});
