/**
 * The door a night run in Tex's own Worker takes (the requests are Tex's Worker's, as `test/recordedDoor.mjs` sends them): its sign-in
 * (`tex_session`, now for the dreams and housekeeping grants too), its spend (`tex_model` purpose `nightly`) and which
 * folder does each built-in job (`tex_notes` `tree_jobs`). These are the attacks: another person's dreams grant learns
 * only its own session and is metered as its own person, whatever it names; a grant that is not a night's cannot
 * spend as one, and a night's cannot spend as anything else; a night cannot run a round on Context's keys, nor slip
 * itself off the daily cap; and the tree's jobs are the session's own store's, whatever the call names.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `nightly` in `texModel.js` `PURPOSES` with the texting clients too: "a night's spend is a night grant's only"
 *    fails.
 * 2. The `nightly` start counted as background (`turnStart(session, controlPlane, true)`): "a night's start is on the
 *    daily cap" fails.
 * 3. The `nightly` op check removed (a round allowed): "a night only starts and meters" fails.
 * 4. `DREAMS_CLIENT_ID` left out of `texSession.js` `TURN_CLIENTS`: "a dream's grant learns its own session" fails.
 * 5. `tree_jobs` taking a store from the call (`treeJobs(a.store ?? store)`): "the tree's jobs are the session's own
 *    store's" fails.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { texModelAction } from "../src/tools/texModel.js";
import { texNotes } from "../src/tools/texNotes.js";
import { doorCall } from "./recordedDoor.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-tex-nightly.test";
const ANA_DREAMS = `cat_texnight_anad_${"0".repeat(21)}`;
const BEE_DREAMS = `cat_texnight_beed_${"1".repeat(21)}`;
const ANA_HOUSE = `cat_texnight_anah_${"2".repeat(21)}`;
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLETN",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETN",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

/** The `CONTEXT_MCP` binding as Tex's Worker holds it. */
const binding = {
  async fetch(request) {
    const { ctx, settle } = createWorkerCtx();
    const response = await TexMcp.fetch(request, env, ctx);
    await settle();
    return response;
  },
};
const action = (token, name, args) => doorCall(binding, token, { name, arguments: args }, { action: true });

let controlPlane;
const restore = [];
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restore.push(s3.install());
  controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_texnight_ana", "texnightana", storage("texnight-ana"));
  controlPlane.addWorkspace("ws_texnight_bee", "texnightbee", storage("texnight-bee"));
  for (const bucket of ["texnight-ana", "texnight-bee"]) s3.bucketFor(bucket).set("index.md", { body: "# Home", etag: "i0" });
  const scopes = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_texnight_ana", role: "owner", userId: "user_texnight_ana", accessToken: ANA_DREAMS, scopes, clientId: "context_dreams" });
  await controlPlane.addGrant({ workspaceId: "ws_texnight_bee", role: "owner", userId: "user_texnight_bee", accessToken: BEE_DREAMS, scopes, clientId: "context_dreams" });
  await controlPlane.addGrant({ workspaceId: "ws_texnight_ana", role: "owner", userId: "user_texnight_ana", accessToken: ANA_HOUSE, scopes, clientId: "context_housekeeping" });
  controlPlane.setBuiltinVerdict("ws_texnight_ana", { allowed: true });
  controlPlane.setBuiltinVerdict("ws_texnight_bee", { allowed: true });
});
after(() => {
  for (const undo of restore.reverse()) undo?.();
});

test("a dream's grant learns its own session, never another's; housekeeping's too", async () => {
  // The night run in Tex's Worker signs in on what this answers, once per run.
  const ana = await action(ANA_DREAMS, "tex_session", {});
  assert.notEqual(ana.isError, true, JSON.stringify(ana).slice(0, 300));
  assert.equal(ana.structuredContent.session.workspaceId, "ws_texnight_ana");
  assert.equal(ana.structuredContent.session.actorClientId, "context_dreams");
  for (const other of ["ws_texnight_bee", "user_texnight_bee", ANA_DREAMS]) assert.ok(!JSON.stringify(ana).includes(other), other);
  const house = await action(ANA_HOUSE, "tex_session", {});
  assert.equal(house.structuredContent.session.actorClientId, "context_housekeeping");
  const named = await action(BEE_DREAMS, "tex_session", { workspaceId: "ws_texnight_ana" });
  assert.equal(named.isError, true);
  assert.ok(!JSON.stringify(named).includes("ws_texnight_ana"));
});

test("a night's start is on the daily cap, and its meter is the session's own person, whatever the call names", async () => {
  const starts = controlPlane.builtinStarts.length;
  const reports = controlPlane.builtinReports.length;
  const started = await action(BEE_DREAMS, "tex_model", { purpose: "nightly", op: "start", background: true, workspaceId: "ws_texnight_ana" });
  assert.notEqual(started.isError, true, JSON.stringify(started).slice(0, 300));
  assert.deepEqual(started.structuredContent, { allowed: true, reason: null });
  const metered = await action(BEE_DREAMS, "tex_model", { purpose: "nightly", op: "meter", model: "anthropic/claude-test-5", usage: { input: 5, output: 6 }, failed: false, ms: 7, decision: 99, background: true, workspaceId: "ws_texnight_ana" });
  assert.notEqual(metered.isError, true, JSON.stringify(metered).slice(0, 300));
  const newStarts = controlPlane.builtinStarts.slice(starts);
  const newReports = controlPlane.builtinReports.slice(reports);
  assert.deepEqual(newStarts, [{ workspaceId: "ws_texnight_bee", tryIt: false }], "on the cap: never background, never another's");
  assert.equal(newReports.length, 1);
  assert.equal(newReports[0].workspaceId, "ws_texnight_bee");
  assert.equal(newReports[0].decisionTokens, 0, "a night reports no web decision tokens");
  assert.notEqual(newReports[0].background, true, "a night is never background spend");
  assert.equal(newReports[0].inputTokens, 5);
});

test("a night's spend is a night grant's only, and a night grant spends as nothing else", async () => {
  const calls = [];
  const door = { env: {}, controlPlane: new Proxy({}, { get: (_t, name) => async (...args) => (calls.push(name), { allowed: true }) }) };
  const night = { actorClientId: "context_dreams", accessToken: "cat_n", workspaceId: "ws_n", scopes: ["context:read", "context:write"] };
  for (const client of ["context_texts", "context_texts_group", "context_heartbeat", "context_console", "mcp_some_client"]) {
    const result = await texModelAction({ purpose: "nightly", op: "start" }, { ...night, actorClientId: client }, door);
    assert.equal(result.isError, true, client);
  }
  for (const purpose of ["texted-turn", "job-check", "mail-run", "note-run", "self-review"]) {
    const result = await texModelAction({ purpose, op: "start" }, night, door);
    assert.equal(result.isError, true, purpose);
  }
  const readOnly = await texModelAction({ purpose: "nightly", op: "start" }, { ...night, scopes: ["context:read"] }, door);
  assert.equal(readOnly.isError, true);
  assert.deepEqual(calls, [], "nothing was counted or metered");
});

test("a night only starts and meters: no round or ask on Context's keys", async () => {
  const calls = [];
  const door = { env: { AI_GATEWAY_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", AI_GATEWAY_ID: "gw", AI_GATEWAY_TOKEN: "t".repeat(20) }, controlPlane: new Proxy({}, { get: (_t, name) => async () => (calls.push(name), {}) }) };
  const night = { actorClientId: "context_housekeeping", accessToken: "cat_n", workspaceId: "ws_n", scopes: ["context:read", "context:write"] };
  const round = await texModelAction({ purpose: "nightly", op: "round", body: { model: "claude-test-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] } }, night, door);
  const ask = await texModelAction({ purpose: "nightly", op: "ask", model: "anthropic/claude-test-5", messages: [{ role: "user", text: "hi" }] }, night, door);
  assert.equal(round.isError, true);
  assert.equal(ask.isError, true);
  assert.deepEqual(calls, []);
});

test("the tree's jobs are the session's own store's, and no argument names another", async () => {
  const storeOf = (inbox) => ({ treeFacts: async ({ ask }) => (ask === "jobs" ? { served: true, jobs: { inbox, tex: "tex" }, roots: ["tex"] } : { served: false }) });
  const ana = storeOf("ana-inbox");
  const bee = storeOf("bee-inbox");
  const own = await texNotes({ do: "tree_jobs", store: bee, workspaceId: "ws_texnight_bee", context: "@texnightbee" }, ana, { workspaceId: "ws_texnight_ana" });
  assert.deepEqual(own.structuredContent, { jobs: { inbox: "ana-inbox", tex: "tex" }, roots: ["tex"] });
  const none = await texNotes({ do: "tree_jobs" }, {}, { workspaceId: "ws_texnight_ana" });
  assert.deepEqual(none.structuredContent, { jobs: null, roots: [] }, "a store with no facts answers no jobs, as factJobs does");
  // Over the door, on a real store: the session's own answer, in the same shape.
  const real = await action(ANA_DREAMS, "tex_notes", { do: "tree_jobs" });
  assert.notEqual(real.isError, true, JSON.stringify(real).slice(0, 300));
  assert.ok("jobs" in real.structuredContent && Array.isArray(real.structuredContent.roots));
});
