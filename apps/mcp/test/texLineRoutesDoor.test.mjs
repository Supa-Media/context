/**
 * Staff switching one Tex chat between production and staging from the console's People page, asked of Tex's Worker
 * through the gateway (`src/http/texStaffDataDoor.js` `handleTexLineRoutes`,
 * `packages/shared/src/texContract/lineRoutes.cjs`).
 *
 * The attacks: no bearer or a malformed one, an op the contract doesn't have, a switch naming both a phone and a group
 * or neither, a target other than staging or production, and stray fields (a userId, a line, a raw Photon guid) never
 * reach Tex with more than the contract allows; whatever Tex answers, only the contract's shapes come back.
 *
 * Sabotage record (temporary local edits, reverted, 2026-12-01):
 *   lineRouteRequest passing the body through whole     "hands Tex the sign-in and the switch's own fields" fails
 *   lineRouteRequest accepting phone and groupKey both  "a switch that names both ..." fails
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import worker from "../src/index.js";
import { handleTexLineRoutes } from "../src/http/texStaffDataDoor.js";
import { lineRouteRequest, LINE_ROUTES_PATH } from "../../../packages/shared/src/texContract/lineRoutes.cjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const SIGN_IN = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJl";
const AUTH = { authorization: `Bearer ${SIGN_IN}` };
const PHONE = "+15550100123";
const KEY = "a".repeat(64);

function texting(answer) {
  const calls = [];
  return {
    calls,
    async lineRoutes(call) {
      calls.push(call);
      return typeof answer === "function" ? answer(call) : answer;
    },
  };
}

const post = (body, headers = {}) =>
  new Request(`https://gateway.example.test${LINE_ROUTES_PATH}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("hands Tex the sign-in and the switch's own fields, nothing else", async () => {
  const tex = texting({ status: "ok", data: { ok: true, to: "staging", was: "production", told: true } });
  const response = await handleTexLineRoutes(post({ op: "switch", to: "staging", phone: PHONE, userId: "user_someone", line: "+15550100999", chat: "any;-;x" }, AUTH), {}, { texting: tex });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok", data: { ok: true, to: "staging", was: "production", told: true } });
  await handleTexLineRoutes(post({ op: "switch", to: "production", groupKey: KEY }, AUTH), {}, { texting: tex });
  await handleTexLineRoutes(post({ op: "list", phone: PHONE }, AUTH), {}, { texting: tex });
  assert.deepEqual(tex.calls, [
    { op: "switch", to: "staging", phone: PHONE, token: SIGN_IN },
    { op: "switch", to: "production", groupKey: KEY, token: SIGN_IN },
    { op: "list", token: SIGN_IN },
  ]);
});

test("a switch that names both a phone and a group, or neither, or anywhere but staging or production, never reaches Tex", async () => {
  const tex = texting({ status: "ok", data: { ok: true } });
  for (const body of [
    { op: "switch", to: "staging", phone: PHONE, groupKey: KEY },
    { op: "switch", to: "staging" },
    { op: "switch", to: "everyone", phone: PHONE },
    { op: "switch", to: "staging", phone: "5550100123" },
    { op: "switch", to: "staging", groupKey: "A".repeat(64) },
    { op: "tester", address: PHONE, kind: "staff" },
    [],
    "{",
  ]) {
    const response = await handleTexLineRoutes(post(body, AUTH), {}, { texting: tex });
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  for (const headers of [{}, { authorization: "Basic abc" }, { authorization: "Bearer a b" }]) {
    const response = await handleTexLineRoutes(post({ op: "list" }, headers), {}, { texting: tex });
    assert.equal(response.status, 403);
  }
  assert.equal((await handleTexLineRoutes(new Request(`https://gateway.example.test${LINE_ROUTES_PATH}`), {}, { texting: tex })).status, 405);
  assert.deepEqual(tex.calls, []);
  assert.equal(lineRouteRequest(null), null);
});

test("only the contract's shapes come back, and a Worker without the door is unavailable", async () => {
  for (const [answer, status, body] of [
    [{ status: "refused", why: "not staff" }, 403, { status: "refused" }],
    [{ status: "ok", data: { ok: false, error: "Not on the roster." }, token: SIGN_IN }, 200, { status: "ok", data: { ok: false, error: "Not on the roster." } }],
    [() => Promise.reject(new Error("down")), 503, { status: "unavailable" }],
  ]) {
    const response = await handleTexLineRoutes(post({ op: "list" }, AUTH), {}, { texting: texting(answer) });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), body);
  }
  assert.equal((await handleTexLineRoutes(post({ op: "list" }, AUTH), { TEXTING: { staffData() {} } })).status, 503);
});

test("the gateway routes it to Tex before any session, with the open CORS header", async () => {
  const tex = texting({ status: "ok", data: { ok: true, routes: [] } });
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(post({ op: "list" }, AUTH), { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, TEXTING: tex }, ctx);
  await settle();
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(tex.calls, [{ op: "list", token: SIGN_IN }]);
});
