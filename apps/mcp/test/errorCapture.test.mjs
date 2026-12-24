import assert from "node:assert/strict";
import { captureGatewayError } from "../src/observability/errorCapture.js";
import gateway from "../src/index.js";

/** What reaches PostHog about an unhandled gateway error, and what never does (SUPA-256). Fixture values are made up. */
const SECRET = "Fictional private note title";
const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return new Response("ok"); };
const pending = [];
const ctx = { waitUntil: (promise) => pending.push(promise) };
const on = { POSTHOG_PROJECT_TOKEN: "phc_fixture" };

try {
  captureGatewayError({}, ctx, "gateway", new Error(SECRET), 0);
  captureGatewayError({ POSTHOG_PROJECT_TOKEN: "nonsense" }, ctx, "gateway", new Error(SECRET), 0);
  captureGatewayError({ ...on, POSTHOG_ERRORS_ENABLED: "false" }, ctx, "gateway", new Error(SECRET), 0);
  assert.equal(sent.length, 0, "nothing is sent without a token, with a malformed one, or switched off");

  const error = new TypeError(SECRET);
  error.stack = SECRET;
  captureGatewayError(on, ctx, "gateway", error, 0);
  await Promise.all(pending);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://us.i.posthog.com/capture/");
  assert.equal(sent[0].body.event, "$exception");
  assert.deepEqual(sent[0].body.properties.$exception_list, [{ type: "TypeError", value: "[redacted]" }]);
  assert.ok(!JSON.stringify(sent).includes(SECRET), "neither the message nor the stack leaves");

  for (let at = 1; at < 60_000; at += 1_000) captureGatewayError(on, ctx, "gateway", new TypeError(SECRET), at);
  assert.equal(sent.length, 1, "an outage sends one event a minute per class and door");
  captureGatewayError(on, ctx, "gateway", new RangeError(SECRET), 2);
  captureGatewayError(on, ctx, "tex-mcp", new TypeError(SECRET), 2);
  captureGatewayError(on, ctx, "gateway", new TypeError(SECRET), 60_000);
  assert.equal(sent.length, 4);

  const named = new Error("x");
  named.name = SECRET;
  captureGatewayError(on, ctx, "named", named, 0);
  captureGatewayError(on, ctx, "thrown", { name: SECRET }, 0);
  captureGatewayError(on, ctx, "hostile", new Proxy(new Error("x"), { get() { throw new Error(SECRET); } }), 0);
  assert.ok(sent.slice(4).every((item) => item.body.properties.$exception_list[0].type === "Error"));
  assert.ok(!JSON.stringify(sent).includes(SECRET));
  assert.doesNotThrow(() => captureGatewayError(on, undefined, "no-ctx", new Error("x")));

  // Through the gateway itself: the caller still gets the plain 500, and the door is named.
  const before = sent.length;
  const env = { ...on, get CONTROL_PLANE_URL() { throw new SyntaxError(SECRET); } };
  const answer = await gateway.fetch(new Request("https://gateway.example.test/mcp"), env, ctx);
  await Promise.all(pending);
  assert.equal(answer.status, 500);
  assert.deepEqual(await answer.json(), { error: "server_error" });
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1).body.properties.$exception_source, "gateway");
  assert.equal(sent.at(-1).body.properties.$exception_list[0].type, "SyntaxError");
  assert.ok(!JSON.stringify(sent).includes(SECRET));
  console.log("PASS  gateway errors reach PostHog as a class and a door, nothing else");
} finally {
  globalThis.fetch = realFetch;
}
