// The app's load times reach Analytics Engine as fixed names and milliseconds, and nothing else does
// (docs/decisions/observability/app-timings.md).
// Sabotage: drop the `NAMES` check in `timingPoint`, or the client check → a test here fails. Take the path out of
// `route.js` → the door test fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { MAIL_ACTS } from "../src/live/mailActRoute.js";
import { APP_TIMINGS_PATH, MAX_TIMINGS, handleAppTimings, timingPoint, vitalPoints } from "../src/observability/appTimings.js";
import calls from "../../../packages/shared/src/appCalls.cjs";

const session = { actorClientId: "context_console", workspaceId: "ws_secret", workspaceSlug: "nora", userId: "user_secret" };
const dataset = () => {
  const points = [];
  return { points, writeDataPoint: (point) => points.push(point) };
};
const ask = (body) => new Request(`https://gateway.test${APP_TIMINGS_PATH}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const reply = { kind: "call", name: "files/mail:reply", end: "stopped", ms: 8000.4 };

test("a timing is one point that says nothing of who or where", async () => {
  const CALL_COUNTS = dataset();
  const response = await handleAppTimings(ask({ platform: "web", timings: [reply, { kind: "open", name: "/note/:context/:value", end: "ok", ms: 2100, gap: 1500 }] }), { CALL_COUNTS }, session);
  assert.deepEqual(await response.json(), { kept: 2 });
  assert.deepEqual(CALL_COUNTS.points, [
    { indexes: ["call files/mail:reply"], blobs: ["app", "call", "files/mail:reply", "stopped", "web"], doubles: [1, 8000, 0] },
    { indexes: ["open /note/:context/:value"], blobs: ["app", "open", "/note/:context/:value", "ok", "web"], doubles: [1, 2100, 1500] },
  ]);
  assert.doesNotMatch(JSON.stringify(CALL_COUNTS.points), /secret|nora/);
});

test("a name that is not one of ours, or a number that is not a time, is dropped", () => {
  const bad = [
    { ...reply, name: "/@nora/files/read" }, { ...reply, kind: "toString" }, { ...reply, end: "maybe" }, { ...reply, ms: -1 },
    { ...reply, ms: 1e9 }, { ...reply, gap: "9" }, { kind: "open", name: "/note/@nora/My Plan", end: "ok", ms: 1 },
    { kind: "wait", name: "Loading Nora", end: "ok", ms: 1 }, { kind: "convex", name: "my plan", end: "ok", ms: 1 }, null, "x",
  ];
  for (const timing of bad) assert.equal(timingPoint(timing, "web"), null, JSON.stringify(timing));
});

test("only the app, only a body it could have sent, and a full dataset fails nothing", async () => {
  const good = { platform: "web", timings: [reply] };
  assert.equal((await handleAppTimings(ask(good), {}, { ...session, actorClientId: "some_ai" })).status, 403);
  assert.equal((await handleAppTimings(ask("{"), {}, session)).status, 400);
  assert.equal((await handleAppTimings(ask({ ...good, platform: "nora" }), {}, session)).status, 400);
  assert.equal((await handleAppTimings(ask({ platform: "web", timings: Array(MAX_TIMINGS + 1).fill(reply) }), {}, session)).status, 400);
  assert.equal((await handleAppTimings(ask(" ".repeat(40_000)), {}, session)).status, 413);
  assert.equal((await handleAppTimings(ask(good), {}, session)).status, 200);
  assert.equal((await handleAppTimings(ask(good), { CALL_COUNTS: { writeDataPoint: () => { throw new Error("full"); } } }, session)).status, 200);
});

test("the door asks who is calling before it reads a timing", async () => {
  const CALL_COUNTS = dataset();
  const env = { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "test-secret", CALL_COUNTS };
  const response = await worker.fetch(ask({ platform: "web", timings: [reply] }), env, { waitUntil() {} });
  assert.equal(response.status, 401);
  assert.equal(CALL_COUNTS.points.filter((point) => point.blobs[0] === "app").length, 0);
});

test("the acts on Agent Mail are the ones its route takes", () => {
  assert.deepEqual([...calls.MAIL_ACT_NAMES], [...MAIL_ACTS]);
});

// Sabotage: drop the `SESSION` check in `vitalPoints`, or its check of `ms` → the second test here fails.
const launch = { platform: "ios", session: "0123456789abcdef", items: [{ kind: "session" }, { kind: "start", ms: 1834.6 }, { kind: "error" }] };

test("a launch's vitals are one point each in their own dataset, and say nothing of who", async () => {
  const CALL_COUNTS = dataset();
  const APP_VITALS = dataset();
  const response = await handleAppTimings(ask({ platform: "ios", timings: [], vitals: launch }), { CALL_COUNTS, APP_VITALS }, session);
  assert.deepEqual(await response.json(), { kept: 3 });
  assert.deepEqual(APP_VITALS.points, [
    { indexes: ["0123456789abcdef"], blobs: ["session", "ios"], doubles: [1, 0, 0] },
    { indexes: ["0123456789abcdef"], blobs: ["start", "ios"], doubles: [1, 1835, 1] },
    { indexes: ["0123456789abcdef"], blobs: ["error", "ios"], doubles: [1, 0, 0] },
  ]);
  assert.equal(CALL_COUNTS.points.length, 0);
  assert.equal((await handleAppTimings(ask({ platform: "ios", timings: [], vitals: launch }), { APP_VITALS: { writeDataPoint: () => { throw new Error("full"); } } }, session)).status, 200);
});

test("a vital the app could not have noted is dropped", () => {
  for (const bad of [null, "x", { ...launch, session: "user_secret" }, { ...launch, platform: "web-phone" }, { ...launch, items: "session" }]) assert.deepEqual(vitalPoints(bad), []);
  const items = [{ kind: "session", ms: 5 }, { kind: "load" }, { kind: "load", ms: 1e9 }, { kind: "nora", ms: 1 }];
  assert.deepEqual(vitalPoints({ ...launch, items }), []);
  assert.equal(vitalPoints({ ...launch, items: [{ kind: "error" }, { kind: "error" }] }).length, 1);
});
