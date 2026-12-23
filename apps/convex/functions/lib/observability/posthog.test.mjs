import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { captureFeedbackDeliveryFailure } from "./posthog.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.POSTHOG_ERRORS_ENABLED;
  delete process.env.POSTHOG_PROJECT_TOKEN;
});

test("does not send unless enabled with a valid project token", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; };
  process.env.POSTHOG_PROJECT_TOKEN = "phc_123";
  await captureFeedbackDeliveryFailure();
  process.env.POSTHOG_ERRORS_ENABLED = "true";
  process.env.POSTHOG_PROJECT_TOKEN = "invalid";
  await captureFeedbackDeliveryFailure();
  assert.equal(calls, 0);
});

test("sends only fixed redacted failure details", async () => {
  process.env.POSTHOG_ERRORS_ENABLED = "true";
  process.env.POSTHOG_PROJECT_TOKEN = "phc_123";
  let sent;
  globalThis.fetch = async (url, options) => { sent = { url, ...options }; };
  await captureFeedbackDeliveryFailure();
  assert.equal(sent.url, "https://us.i.posthog.com/capture/");
  assert.deepEqual(JSON.parse(sent.body), {
    api_key: "phc_123", event: "$exception", distinct_id: "context-convex",
    properties: { $exception_list: [{ type: "Error", value: "[redacted]" }], $exception_source: "convex-feedback-delivery" },
  });
  assert.ok(sent.signal instanceof AbortSignal);
});

test("a transport failure does not escape", async () => {
  process.env.POSTHOG_ERRORS_ENABLED = "true";
  process.env.POSTHOG_PROJECT_TOKEN = "phc_123";
  globalThis.fetch = async () => { throw new Error("network unavailable"); };
  await assert.doesNotReject(captureFeedbackDeliveryFailure());
});
