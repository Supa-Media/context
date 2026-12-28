/**
 * The gateway's side of a bot's run on Cloudflare (`src/controlPlane/botRuns.js`): each call goes to its route behind
 * the gateway's secret with the body the control plane reads, and hands back the parsed answer or null. Fake values.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createControlPlane } from "../src/controlPlane/index.js";

const ORIGIN = "https://control-plane.example.invalid";
const env = { CONTROL_PLANE_URL: ORIGIN, GATEWAY_SECRET: "fake-gateway-secret" };

function recording(status, answer) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(answer), { status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchImpl };
}

test("botRunGrant posts the run and returns the grant", async () => {
  const grant = { accessToken: "cat_fake", grantId: "grant1", expiresAt: 1 };
  const { calls, fetchImpl } = recording(200, { grant });
  const answer = await createControlPlane(env, { fetchImpl }).botRunGrant("workspace1", { owner: "@nora", bot: "finance", botName: "Finance" });
  assert.deepEqual(answer, { grant });
  assert.match(calls[0].url, /\/gateway\/bots\/run-grant$/);
  assert.equal(calls[0].init.headers.Authorization, "Bearer fake-gateway-secret");
  assert.deepEqual(JSON.parse(calls[0].init.body), { workspaceId: "workspace1", owner: "@nora", bot: "finance", botName: "Finance" });
});

test("botRunEnd posts the bot and returns the status; an answer that is not an object throws", async () => {
  const { calls, fetchImpl } = recording(200, { status: "ended" });
  assert.deepEqual(await createControlPlane(env, { fetchImpl }).botRunEnd("workspace1", { owner: "nora", bot: "finance" }), { status: "ended" });
  assert.match(calls[0].url, /\/gateway\/bots\/run-end$/);
  assert.deepEqual(JSON.parse(calls[0].init.body), { workspaceId: "workspace1", owner: "nora", bot: "finance" });
  await createControlPlane(env, { fetchImpl }).botRunEnd("workspace1", { owner: "nora", bot: "finance", grants: ["a".repeat(64)] });
  assert.deepEqual(JSON.parse(calls[1].init.body), { workspaceId: "workspace1", owner: "nora", bot: "finance", hashedAccessTokens: ["a".repeat(64)] });
  const odd = recording(200, ["not", "an", "object"]);
  await assert.rejects(createControlPlane(env, { fetchImpl: odd.fetchImpl }).botRunEnd("workspace1", { owner: "nora", bot: "finance" }));
});

test("a refused body throws rather than reading as no grant", async () => {
  const { fetchImpl } = recording(400, { error: "bad_request" });
  await assert.rejects(createControlPlane(env, { fetchImpl }).botRunGrant("workspace1", { owner: "@nora", bot: "Bad Bot", botName: "x" }));
});
