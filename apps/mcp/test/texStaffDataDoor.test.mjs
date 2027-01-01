/**
 * The staff console's Tex figures and Settings → Feedback, asked of Tex's Worker through the gateway
 * (`src/http/texStaffDataDoor.js`, `packages/shared/src/texContract/staffData.cjs`).
 *
 * The attacks: a request with no bearer, a grant instead of a sign-in, a stray field naming a person, a Feedback
 * switch on a grant that is not the console's, or a body naming someone else, never reach Tex with more than the
 * contract allows; and whatever Tex's Worker answers, only the contract's shapes come back.
 */
import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import worker from "../src/index.js";
import { handleFeedbackSharing, handleTexStaffData } from "../src/http/texStaffDataDoor.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const S3_ENDPOINT = "https://s3.example-staff-data.test";
const CONSOLE_TOKEN = `cat_sdata_console_${"0".repeat(21)}`;
const OTHER_TOKEN = `cat_sdata_other_${"1".repeat(23)}`;
const SIGN_IN = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJl";

function texting(answer) {
  const calls = [];
  return {
    calls,
    async staffData(call) {
      calls.push(["staffData", call]);
      return typeof answer === "function" ? answer(call) : answer;
    },
    async feedbackSharing(call) {
      calls.push(["feedbackSharing", call]);
      return typeof answer === "function" ? answer(call) : answer;
    },
  };
}

const post = (path, body, headers = {}) =>
  new Request(`https://gateway.example.test${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

async function through(request, env) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(request, env, ctx);
  await settle();
  return response;
}

test("staff data hands Tex the sign-in and the op's own fields, nothing else", async () => {
  const tex = texting({ status: "ok", data: { textsIn: 3 } });
  const response = await handleTexStaffData(post("/tex/staff-data", { op: "stats", from: 1, to: 2, userId: "someone" }, { authorization: `Bearer ${SIGN_IN}` }), {}, { texting: tex });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok", data: { textsIn: 3 } });
  assert.deepEqual(tex.calls, [["staffData", { token: SIGN_IN, op: "stats", from: 1, to: 2 }]]);
});

test("staff data with no bearer, a malformed one or an unknown op never reaches Tex", async () => {
  const tex = texting({ status: "ok", data: {} });
  for (const headers of [{}, { authorization: "Basic abc" }, { authorization: "Bearer a b" }]) {
    const response = await handleTexStaffData(post("/tex/staff-data", { op: "stats" }, headers), {}, { texting: tex });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { status: "refused" });
  }
  const bad = await handleTexStaffData(post("/tex/staff-data", { op: "drop_tables" }, { authorization: `Bearer ${SIGN_IN}` }), {}, { texting: tex });
  assert.equal(bad.status, 400);
  const notJson = await handleTexStaffData(post("/tex/staff-data", "{", { authorization: `Bearer ${SIGN_IN}` }), {}, { texting: tex });
  assert.equal(notJson.status, 400);
  const get = await handleTexStaffData(new Request("https://gateway.example.test/tex/staff-data"), {}, { texting: tex });
  assert.equal(get.status, 405);
  assert.deepEqual(tex.calls, []);
});

test("only the contract's shapes come back, and an unreachable Worker is unavailable", async () => {
  const auth = { authorization: `Bearer ${SIGN_IN}` };
  for (const [answer, status, body] of [
    [{ status: "refused", why: "not staff: user_123" }, 403, { status: "refused" }],
    [{ status: "ok", data: null }, 503, { status: "unavailable" }],
    [{ status: "ok", data: { n: 1 }, token: SIGN_IN }, 200, { status: "ok", data: { n: 1 } }],
    ["ok", 503, { status: "unavailable" }],
    [() => Promise.reject(new Error("down")), 503, { status: "unavailable" }],
  ]) {
    const response = await handleTexStaffData(post("/tex/staff-data", { op: "spend" }, auth), {}, { texting: texting(answer) });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), body);
  }
  const none = await handleTexStaffData(post("/tex/staff-data", { op: "spend" }, auth), {}, { texting: null });
  assert.equal(none.status, 503);
});

test("the Feedback switch is the console grant's own person, whatever the body names", async () => {
  const tex = texting({ status: "ok", data: { sharing: true, changed: true } });
  const session = { actorClientId: "context_console", actorUserId: "user_me" };
  const response = await handleFeedbackSharing(post("/tex/feedback-sharing", { share: true, userId: "user_someone_else" }), {}, session, { texting: tex });
  assert.equal(response.status, 200);
  assert.deepEqual(tex.calls, [["feedbackSharing", { userId: "user_me", share: true }]]);
  const asked = await handleFeedbackSharing(post("/tex/feedback-sharing", {}), {}, session, { texting: tex });
  assert.equal(asked.status, 200);
  assert.deepEqual(tex.calls[1], ["feedbackSharing", { userId: "user_me" }]);
  const bad = await handleFeedbackSharing(post("/tex/feedback-sharing", { share: "yes" }), {}, session, { texting: tex });
  assert.equal(bad.status, 400);
  for (const other of [{ actorClientId: "context_texts", actorUserId: "user_me" }, { actorClientId: "context_console" }, null]) {
    const refused = await handleFeedbackSharing(post("/tex/feedback-sharing", { share: false }), {}, other, { texting: tex });
    assert.equal(refused.status, 403);
  }
  assert.equal(tex.calls.length, 2);
});

describe("through the gateway", () => {
  let restore = [];
  const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, GATEWAY_SECRET };
  before(async () => {
    const s3 = createS3Backend(S3_ENDPOINT);
    restore.push(s3.install());
    const controlPlane = createControlPlaneStub();
    restore.push(controlPlane.install());
    controlPlane.serveTreesFrom(null, { s3 });
    notesOnObjects(controlPlane, env);
    const storage = { provider: "s3", endpoint: S3_ENDPOINT, region: "auto", bucket: "sdata", accessKeyId: "AKIAEXAMPLEEXAMPLESD", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLESD", forcePathStyle: true, capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" }, status: "active" };
    controlPlane.addWorkspace("ws_sdata", "sdatauser", storage);
    const scopes = ["context:read", "context:write", "context:private"];
    await controlPlane.addGrant({ workspaceId: "ws_sdata", role: "owner", userId: "user_sdata", accessToken: CONSOLE_TOKEN, scopes, clientId: "context_console" });
    await controlPlane.addGrant({ workspaceId: "ws_sdata", role: "owner", userId: "user_sdata", accessToken: OTHER_TOKEN, scopes, clientId: "context_texts" });
  });
  after(() => {
    for (const undo of restore.reverse()) undo();
    restore = [];
  });

  test("the gateway routes staff data to Tex without resolving a session", async () => {
    const tex = texting({ status: "ok", data: { n: 2 } });
    const response = await through(post("/tex/staff-data", { op: "review_scores", days: 7 }, { authorization: `Bearer ${SIGN_IN}` }), { ...env, TEXTING: tex });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.deepEqual(tex.calls, [["staffData", { token: SIGN_IN, op: "review_scores", days: 7 }]]);
  });

  test("the gateway routes the Feedback switch on the console's grant, and refuses another client's", async () => {
    const tex = texting({ status: "ok", data: { sharing: false, changed: false } });
    const mine = await through(post("/tex/feedback-sharing", {}, { authorization: `Bearer ${CONSOLE_TOKEN}` }), { ...env, TEXTING: tex });
    assert.equal(mine.status, 200, await mine.clone().text());
    assert.deepEqual(tex.calls, [["feedbackSharing", { userId: "user_sdata" }]]);
    const other = await through(post("/tex/feedback-sharing", { share: true }, { authorization: `Bearer ${OTHER_TOKEN}` }), { ...env, TEXTING: tex });
    assert.equal(other.status, 403);
    const none = await through(post("/tex/feedback-sharing", { share: true }), { ...env, TEXTING: tex });
    assert.equal(none.status, 401);
    assert.equal(tex.calls.length, 1);
  });
});
