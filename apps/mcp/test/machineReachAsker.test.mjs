import { test } from "node:test";
import assert from "node:assert/strict";
import { reachedWorkspace } from "../src/machines/reach.js";
import { TEXTS_GROUP_CLIENT_ID } from "../../../packages/shared/src/texContract/texClients.cjs";

import { createTexMachineMethods } from "../src/controlPlane/texMachines.js";
import { sha256Hex } from "../src/controlPlane/client.js";

/**
 * A group chat's lent computers are asked for by the grant itself: only its token's hash goes to the control plane,
 * which takes the chat and its person from the grant (Patrick, 2026-11-30: a chat's key is an address, never a
 * credential; "pass the grant hash, resolve it in Convex").
 *
 * Sabotage: send `texChatId` or `actorUserId` in the body again and "only the token's hash" fails.
 */
const KEY = "c".repeat(64);
const lent = [{ machineId: "mch_1", workspaceId: "ws_a", ownerId: "user_ada" }];

function groupSession(token) {
  const session = { actorClientId: TEXTS_GROUP_CLIENT_ID, actorUserId: "user_ada", texChatId: KEY };
  if (token !== undefined) Object.defineProperty(session, "accessToken", { value: token, enumerable: false });
  return session;
}

test("a group reaches a lent computer's workspace only for a run already going, asked for with the session itself", async () => {
  const asked = [];
  const controlPlane = { texMachinesForChat: async (session) => (asked.push(session), lent) };
  const session = groupSession("cat_ada_group_000000000000");
  assert.equal(await reachedWorkspace(session, controlPlane, "ws_a"), null);
  assert.equal(asked.length, 0);
  assert.deepEqual(await reachedWorkspace(session, controlPlane, "ws_a", { started: true }), { workspaceId: "ws_a" });
  assert.equal(await reachedWorkspace(session, controlPlane, "ws_b", { started: true }), null);
  assert.equal(asked[0], session);
});

test("the control plane is sent only the token's hash, never the chat's key or the person", async () => {
  const bodies = [];
  const methods = createTexMachineMethods({ post: async (path, body) => (bodies.push({ path, body }), { machines: lent }) });
  const token = "cat_ada_group_000000000000";
  assert.deepEqual(await methods.texMachinesForChat(groupSession(token)), lent);
  assert.deepEqual(bodies, [{ path: "/gateway/machines/for-chat", body: { hashedAccessToken: await sha256Hex(token), started: true } }]);
  // A session with no token of its own asks for nothing.
  assert.deepEqual(await methods.texMachinesForChat(groupSession()), []);
  assert.equal(bodies.length, 1);
});
