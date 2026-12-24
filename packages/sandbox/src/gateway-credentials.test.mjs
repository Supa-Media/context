import assert from "node:assert/strict";
import test from "node:test";
import { prepareGatewayCredentials } from "./gateway-credentials.mjs";

const env = {
  PR: "42",
  PREVIEW_SCOPED_AUTH: "yes",
  CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
  CLOUDFLARE_API_TOKEN: "preview-token",
  SCOPED_GATEWAY_SECRET: "1".repeat(64),
  SCOPED_AGENT_WORKER_SECRET: "2".repeat(64),
};
const path = `/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/context-mcp-pr42/secrets`;

test("retains the control plane URL, replaces scoped secrets, and removes the old providers", async () => {
  const names = new Map([
    ["CONTROL_PLANE_URL", "https://control.invalid"],
    ["GATEWAY_SECRET", "legacy"],
    ["AGENT_WORKER_SECRET", "legacy"],
    ["AI_GATEWAY_TOKEN", "legacy"],
    ["TRANSCRIBE_WORKER_SECRET", "legacy"],
  ]);
  const writes = [];
  await prepareGatewayCredentials(env, async (url, init) => {
    assert.equal(new URL(url).origin, "https://api.cloudflare.com");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer preview-token");
    if (init.method === "GET") {
      assert.equal(new URL(url).pathname, path);
      return Response.json({ success: true, result: [...names.keys()].map((name) => ({ name, type: "secret_text" })) });
    }
    writes.push(init.method);
    if (init.method === "PUT") {
      assert.equal(new URL(url).pathname, path);
      const { name, text, type } = JSON.parse(init.body);
      assert.equal(type, "secret_text");
      names.set(name, text);
    } else {
      assert.equal(init.method, "DELETE");
      assert.ok(new URL(url).pathname.startsWith(path + "/"));
      names.delete(new URL(url).pathname.slice(path.length + 1));
    }
    return Response.json({ success: true, result: null });
  });
  assert.deepEqual(writes.sort(), ["DELETE", "DELETE", "PUT", "PUT"]);
  assert.deepEqual(names, new Map([
    ["CONTROL_PLANE_URL", "https://control.invalid"],
    ["GATEWAY_SECRET", env.SCOPED_GATEWAY_SECRET],
    ["AGENT_WORKER_SECRET", env.SCOPED_AGENT_WORKER_SECRET],
  ]));
});

test("allows first deploy only on Cloudflare's exact worker-not-found response", async () => {
  await prepareGatewayCredentials(env, async (url, init) => {
    assert.equal(new URL(url).pathname, path);
    assert.equal(init.method, "GET");
    return Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 404 });
  });
  await assert.rejects(prepareGatewayCredentials(env, async () =>
    Response.json({ success: false, errors: [{ code: 12345 }] }, { status: 404 }),
  ));
});

test("does not mutate secrets if configuration or binding metadata is incomplete", async () => {
  for (const settings of [{ PR: "42\n" }, { PR: "42/../../other" }, { PREVIEW_SCOPED_AUTH: "no" }, { SCOPED_AGENT_WORKER_SECRET: "" }]) {
    await assert.rejects(prepareGatewayCredentials({ ...env, ...settings }, () => assert.fail("called Cloudflare")));
  }
  for (const result of [undefined, [{ name: "AI_GATEWAY_TOKEN" }], [{ name: "../wrong", type: "secret_text" }]]) {
    let calls = 0;
    await assert.rejects(prepareGatewayCredentials(env, async () => {
      calls++;
      return Response.json({ success: true, result });
    }));
    assert.equal(calls, 1);
  }
});

test("rejects a mutation failure and unexpected secrets remaining after cleanup", async () => {
  for (const deleteSucceeded of [false, true]) {
    const methods = [];
    await assert.rejects(prepareGatewayCredentials(env, async (_url, { method }) => {
      methods.push(method);
      if (method === "GET") return Response.json({ success: true, result: [{ name: "UNEXPECTED", type: "secret_text" }] });
      return Response.json({ success: method !== "DELETE" || deleteSucceeded });
    }));
    assert.equal(methods.at(-1), deleteSucceeded ? "GET" : "DELETE");
  }
});
