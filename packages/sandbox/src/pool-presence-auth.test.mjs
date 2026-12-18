import { test } from "node:test";
import assert from "node:assert/strict";
import { authorizePreviewRelay, handleRelay, rememberCallback, RELAY_PATH } from "./pool/presence-auth.mjs";
import { scopedEnv } from "./pool/adapter.mjs";

const name = JSON.stringify(["pr42", 3, "hash"]);
const input = { accessToken: "fixture grant never persisted", recipients: [{ id: "reader" }, { id: "removed" }] };
const secret = "a".repeat(64);
async function connect() {
  const saved = new Map();
  const storage = { put: (k, v) => saved.set(k, v), get: k => saved.get(k) };
  const env = {
    GATEWAY_SECRET: secret, PREVIEW_POOL: {},
    PREVIEW_PRESENCE: {
      async fetch(request) {
        assert.equal(request.headers.get("x-preview-room"), encodeURIComponent("one/二"));
        assert.notEqual(request.headers.get("x-preview-callback-key"), secret);
        request.headers.set("x-preview-callback-subdomain", "trusted");
        const clean = await rememberCallback(name, storage, request);
        assert.equal(clean.headers.has("x-preview-callback-key"), false);
        assert.equal(clean.headers.has("x-preview-callback-subdomain"), false);
        return new Response(null, {status:204});
      },
    },
  };
  const ns = scopedEnv(env).PRESENCE_ROOM;
  await ns.get(ns.idFromName("one/二")).fetch("https://room.invalid", {headers: {"x-preview-room":"spoof"}});
  assert.ok(!JSON.stringify([...saved]).includes(secret));
  return { env, storage, saved };
}

test("preview relay reaches only its physical tenant and rechecks live access without storing the bearer", async () => {
  const { env, storage, saved } = await connect();
  const result = await authorizePreviewRelay(name, storage, input, async (url, init) => {
    assert.equal(url, "https://" + ["context-mcp-pr42", "trusted", "workers", "dev"].join(".") + RELAY_PATH);
    assert.equal(init.redirect, "manual");
    return handleRelay(new Request(url, init), env, async (_, received) => {
      assert.deepEqual(received, input);
      return { sender: true, recipients: new Set(["reader", "unrelated"]) };
    });
  });
  assert.deepEqual(result, {sender:true, recipients:new Set(["reader"])});
  assert.ok(!JSON.stringify([...saved]).includes(input.accessToken));
});

test("a stale, modified, redirected, or cross-preview callback fails closed", async () => {
  const { env, storage } = await connect();
  let checks = 0;
  const authorize = () => { checks++; return {sender:true, recipients:new Set()}; };
  const denied = {sender:false, recipients:new Set()};
  const now = Date.now;
  try {
    for (const fault of ["expired","modified","redirect","another-key","absent","network"]) {
      const result = await authorizePreviewRelay(name, storage, input, (url, init) => {
        if (fault === "network") throw new Error("offline");
        if (fault === "redirect") return Response.redirect("https://other.invalid");
        if (fault === "modified") init.body += " ";
        if (fault === "expired") Date.now = () => now() + 30000;
        return handleRelay(new Request(url,init), fault === "another-key" ? {...env,GATEWAY_SECRET:"b".repeat(64)} :
          fault === "absent" ? {} : env, authorize);
      });
      Date.now = now;
      assert.deepEqual(result,denied,fault);
    }
  } finally { Date.now = now; }
  assert.equal(checks,0);
});
