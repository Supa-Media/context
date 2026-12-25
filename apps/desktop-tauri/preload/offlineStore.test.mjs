import assert from "node:assert/strict";
import { test } from "node:test";

import { offlineStoreOf } from "../../../packages/desktop-bridge/src/offlineStore.ts";
import { offlineStoreOver } from "./offlineStore.ts";

test("the page accepts it, and a refusal is an error and never an answer", async () => {
  const sent = [];
  let reply = { ok: true, value: "text" };
  const store = offlineStoreOver(async (call) => {
    sent.push(call);
    return reply;
  });
  assert.equal(offlineStoreOf({ offlineStore: store }), store);
  assert.equal(await store.readBody("team", "ws1", "current", "a.md"), "text");
  assert.deepEqual(sent, [{ call: "readBody", scope: "team", workspaceId: "ws1", slot: "current", path: "a.md" }]);
  sent.length = 0;
  await store.forgetPicture();
  assert.deepEqual(sent, [{ call: "forgetPicture" }]);
  reply = { ok: false, message: "no" };
  await assert.rejects(store.setUnsent("k", "words", 1), /no/);
  reply = undefined;
  await assert.rejects(store.unsentRows());
});
