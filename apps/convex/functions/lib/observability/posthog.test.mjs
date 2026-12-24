import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { captureFeedbackDeliveryFailure, captureFeedbackReport } from "./posthog.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.POSTHOG_ERRORS_ENABLED;
  delete process.env.POSTHOG_PROJECT_TOKEN;
});

test("does not send once switched off, or without a valid project token", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; };
  process.env.POSTHOG_PROJECT_TOKEN = "phc_123";
  process.env.POSTHOG_ERRORS_ENABLED = "false";
  await captureFeedbackDeliveryFailure();
  delete process.env.POSTHOG_ERRORS_ENABLED;
  delete process.env.POSTHOG_PROJECT_TOKEN;
  await captureFeedbackDeliveryFailure();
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

const report = {
  feedbackId: "0123456789abcdef0123456789abcdef",
  errorEventId: "0189ABCD-0123-4567-89ab-0123456789ab",
  source: "error", channel: "app", platform: "web", hasScreenshot: true,
};

test("feedback report event stops when switched off", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; };
  process.env.POSTHOG_PROJECT_TOKEN = "phc_123";
  await captureFeedbackReport(report);
  assert.equal(calls, 1);
  process.env.POSTHOG_ERRORS_ENABLED = "false";
  await captureFeedbackReport(report);
  assert.equal(calls, 1);
});

test("feedback report event links the error and carries only bounded metadata", async () => {
  process.env.POSTHOG_ERRORS_ENABLED = "true";
  process.env.POSTHOG_PROJECT_TOKEN = "phc_123";
  let sent;
  globalThis.fetch = async (url, options) => { sent = { url, ...options }; };
  await captureFeedbackReport(report);
  assert.deepEqual(JSON.parse(sent.body), {
    api_key: "phc_123", event: "feedback_report", distinct_id: "context-convex",
    properties: {
      feedback_source: "error", feedback_channel: "app", feedback_platform: "web",
      feedback_has_screenshot: true, feedback_id: report.feedbackId,
      $exception_event_id: "0189abcd-0123-4567-89ab-0123456789ab",
    },
  });
});

test("feedback report event drops unexpected values", async () => {
  process.env.POSTHOG_ERRORS_ENABLED = "true";
  process.env.POSTHOG_PROJECT_TOKEN = "phc_123";
  let sent;
  globalThis.fetch = async (url, options) => { sent = { url, ...options }; };
  await captureFeedbackReport({
    feedbackId: "Fictional Garden Plans", errorEventId: "Fictional Garden Plans",
    source: "Fictional Garden Plans", channel: "x", platform: "y", hasScreenshot: false,
  });
  const body = sent.body;
  assert.ok(!body.includes("Fictional"));
  assert.deepEqual(JSON.parse(body).properties, {
    feedback_source: "other", feedback_channel: "other", feedback_platform: "other", feedback_has_screenshot: false,
  });
});

test("a feedback report event transport failure does not escape", async () => {
  process.env.POSTHOG_ERRORS_ENABLED = "true";
  process.env.POSTHOG_PROJECT_TOKEN = "phc_123";
  globalThis.fetch = async () => { throw new Error("network unavailable"); };
  await assert.doesNotReject(captureFeedbackReport(report));
});
