/**
 * A card Context could not match to its person keeps the bot's queue and is tried again with backoff (`failedStart`),
 * like a busy workspace. Dropping the queue left Steve Jobs, Urkel and Tex Worker silent for hours after the Areas move
 * of 2026-12-16, until new mail came. Sabotage: removing the "not their bot" line from `retryMessage` fails this.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { retryMessage } from "../src/harnesses.js";

test("a card not matched to its person is retried, never dropped", () => {
  assert.equal(typeof retryMessage("not their bot", () => {}), "string");
  assert.equal(typeof retryMessage("workspace busy", () => {}), "string");
  // A model with no host for a minute, or a list that couldn't be read, keeps a queued routine too.
  for (const skip of ["no model", "models unread"]) assert.match(retryMessage(skip, () => {}), /Work is waiting/, skip);
  assert.ok(!retryMessage("paused", () => {}));
});
