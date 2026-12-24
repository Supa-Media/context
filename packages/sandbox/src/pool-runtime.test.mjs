import test from "node:test";
import assert from "node:assert/strict";
import { scopedEnv, wrap } from "./pool/adapter.mjs";

test("the preview adapter supplies logical namespaces but no tenant selector", async () => {
  const calls = [];
  const env = { PREVIEW_POOL: { forward(...args) { calls.push(args); return new Response("ok"); } } };
  const worker = wrap({
    async fetch(request, bindings) {
      const ns = bindings.LIVE_TICKET;
      return ns.get(ns.idFromName("same")).fetch(request);
    },
  });
  const request = new Request("https://test.invalid/spend", { method: "POST" });
  assert.equal(await (await worker.fetch(request, env)).text(), "ok");
  assert.deepEqual(calls, [["LIVE_TICKET", "same", request]]);
  assert.equal(env.LIVE_TICKET, undefined);
  assert.equal(scopedEnv(env).WORKSPACE_STORE, undefined);
  assert.throws(() => scopedEnv({}), /pool/i);
});
