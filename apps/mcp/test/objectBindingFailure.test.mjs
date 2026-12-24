// Why a request's binding could not be opened from its workspace's object (`store/objectBinding.js` `failureOf`): one
// fixed word beside `object_unavailable`, never the error's own text (SUPA-93: bursts of `object_unavailable` on one
// workspace on 2026-12-24, with nothing saying why).
import { test } from "node:test";
import assert from "node:assert/strict";

import { failureOf, openedFromObject } from "../src/store/objectBinding.js";
import { TexObjectRefused } from "../../../packages/shared/src/texContract/texStoreWire.cjs";

const env = { GATEWAY_SECRET: "gateway-secret-for-tests-only-0123456789" };
const session = { workspaceId: "ws_one", actorUserId: "user_a", scope: "team", grantedGroups: [] };
const controlPlane = { objectBehind: async () => false };
const throwing = (error) => ({ open: async () => { throw error; } });

test("each way the object's call fails is named by one fixed word", () => {
  assert.equal(failureOf(new TexObjectRefused("this object belongs to another workspace")), "refused");
  assert.equal(failureOf(Object.assign(new Error("Durable Object is overloaded. Too many requests queued."), { overloaded: true })), "overloaded");
  assert.equal(failureOf(new Error("Durable Object is overloaded.")), "overloaded");
  assert.equal(failureOf(Object.assign(new Error("Durable Object reset because its code was updated."), { retryable: true })), "restarted");
  assert.equal(failureOf(new Error("Network connection lost.")), "restarted");
  assert.equal(failureOf(new Error("Tex store ws.open failed (500)")), "status_500");
  assert.equal(failureOf(new SyntaxError("Unexpected token < in JSON")), "not_json");
  assert.equal(failureOf(new Error("Worker exceeded CPU time limit.")), "limit");
  assert.equal(failureOf(new Error("projects/secret-plan.md could not be read")), "other");
  assert.equal(failureOf(undefined), "other");
});

test("a failed open asks the control plane and says why, and an empty answer is told apart", async () => {
  const overloaded = await openedFromObject(session, env, controlPlane, { client: throwing(Object.assign(new Error("Durable Object is overloaded."), { overloaded: true })) });
  assert.equal(overloaded.opened, null);
  assert.equal(overloaded.reason, "object_unavailable");
  assert.equal(overloaded.failure, "overloaded");
  const refused = await openedFromObject(session, env, controlPlane, { client: throwing(new TexObjectRefused("a call names its workspace")) });
  assert.deepEqual([refused.reason, refused.failure], ["object_unavailable", "refused"]);
  const empty = await openedFromObject(session, env, controlPlane, { client: { open: async () => null } });
  assert.deepEqual([empty.reason, empty.failure], ["object_unavailable", "empty_answer"]);
  // A miss for any other reason carries no failure word.
  const notHome = await openedFromObject(session, env, controlPlane, { client: { open: async () => ({ home: "bucket" }) } });
  assert.deepEqual([notHome.reason, notHome.failure], ["notes_not_in_object", undefined]);
});
