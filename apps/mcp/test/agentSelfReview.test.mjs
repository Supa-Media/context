/**
 * The control-plane call that files a conversation review
 * (`src/controlPlane/feedback.js`; the owner, 2026-10-24): filing waits longer
 * than a lookup.
 *
 * Sabotage record (2026-10-24): filing on the default 8 s control-plane
 * timeout fails "filing a review waits longer than a lookup".
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFeedbackMethods, TEX_REVIEW_FILE_TIMEOUT_MS } from "../src/controlPlane/feedback.js";

test("filing a review waits longer than a lookup", async () => {
  const calls = [];
  const methods = createFeedbackMethods({ post: async (path, body, options) => (calls.push(options), { review: { filed: "scores" } }) });
  assert.equal(await methods.fileTexReview("tok-fake", { reason: "ended" }), "scores");
  assert.equal(calls[0]?.timeoutMs, TEX_REVIEW_FILE_TIMEOUT_MS);
  assert.ok(TEX_REVIEW_FILE_TIMEOUT_MS >= 20_000);
});
