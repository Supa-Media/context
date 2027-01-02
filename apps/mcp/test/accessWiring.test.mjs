// What the real workspace object (`src/workspaceStore.js`) hands `accessWatch.js`, which its own tests hand it themselves:
// the open apps' signal for a changed member (SUPA-203), and the person's Mac for a connection taken back (SUPA-345).
//
// Sabotage record (2026-12-25), each run and seen to fail:
// - `watchMembers` without `judgedAgain` in `workspaceStore.js` fails "a member's change";
// - `watchPerson` without `macs` in `workspaceStore.js` fails "a connection taken back".
import { test } from "node:test";
import assert from "node:assert/strict";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { activityLatest } from "../src/workspaceStore/activityNews.js";
import { serveMembersCall } from "../src/workspaceStore/serveMembers.js";
import { durableSqlite } from "./durableSqlite.mjs";

function object() {
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-access-wiring" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil() {}, getWebSockets: () => [], acceptWebSocket() {}, setWebSocketAutoResponse() {},
  };
  const live = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
  return { live, store: live.ready() };
}

test("the object keeps when a member caught up, and forgets it as they leave", async () => {
  const { store } = object();
  store.rows.setHome("object");
  store.members.put("members", [{ userId: "u1", personalWorkspaceId: "p1", role: "member", groups: [], at: 1 }]);
  store.members.setHome("object");
  assert.deepEqual(activityLatest(store, { userId: "u1" }, 50), { served: true, at: null, seenAt: 50 });
  await serveMembersCall(store, "ws.members.remove", { workspaceId: "ws_1", userIds: ["u1"], at: 60 });
  assert.equal(store.members.member("u1"), null);
  assert.equal(store.activityMarks.get("u1"), null);
});

test("a member's change asks every open app's socket again", () => {
  const { live, store } = object();
  const told = [];
  live.tree.notice = (change) => told.push(change);
  store.members.put("members", [{ userId: "u1", personalWorkspaceId: "p1", role: "member", groups: ["design"], at: 1 }]);
  assert.deepEqual(told.splice(0), [{ all: true }], "joined with a group");
  store.members.put("members", [{ userId: "u1", personalWorkspaceId: "p1", role: "member", groups: [], at: 2 }]);
  assert.deepEqual(told.splice(0), [{ all: true }], "left the group");
  store.members.remove("members", ["u1"], 3);
  assert.deepEqual(told.splice(0), [{ all: true }], "removed");
});

test("a connection taken back closes the Mac that answers on it", () => {
  const { live, store } = object();
  const closed = [];
  live.macs.lockOut = (grants) => closed.push([...grants]);
  store.person.put("connections", [{ grantId: "grant_desk", clientId: "context-app", clientName: "Context", workspaceId: "p1", scopes: ["context:read"], tokenHash: "1".repeat(64), refreshHash: "2".repeat(64), expiresAt: Date.now() + 60_000, status: "active", at: 1 }]);
  assert.deepEqual(closed, []);
  store.person.revoke("grant_desk", 2);
  assert.deepEqual(closed, [["grant_desk"]]);
});
