/**
 * What else an isolate runs when a call starts (`src/http/isolateLoad.js`, `projects/context-mcp-memory`,
 * 2026-12-05): a killed request writes no end line, so its start line must name the calls running beside it and the
 * after-response work still pending.
 *
 * Sabotage record (temporary local edit, reverted): `leave` made a no-op; the "ended call is gone" check fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { countBehind, enterCall } from "../src/http/isolateLoad.js";

test("a start line names the calls still running in the isolate, and an ended call is gone", () => {
  const first = enterCall("tools/call:write:mail", 1_000);
  const second = enterCall("tools/call:fetch", 4_000);
  assert.equal(second.fields.running, 1);
  assert.deepEqual(second.fields.others, ["tools/call:write:mail:3s"]);
  assert.equal(second.fields.seq, first.fields.seq + 1);
  assert.equal(second.fields.isolate, first.fields.isolate);
  first.leave();
  second.leave();
  const third = enterCall("tools/call:search", 5_000);
  assert.equal(third.fields.running, 0);
  third.leave();
});

test("a call that never left is forgotten after ten minutes", () => {
  enterCall("tools/call:write", 0);
  const later = enterCall("tools/call:fetch", 11 * 60 * 1000);
  assert.equal(later.fields.running, 0);
  later.leave();
});

test("after-response work counts as behind until it settles", async () => {
  const handed = [];
  const ctx = countBehind({ waitUntil: (promise) => handed.push(promise), passThroughOnException() {} });
  let open;
  ctx.waitUntil(new Promise((resolve) => (open = resolve)));
  const during = enterCall("tools/call:write", Date.now());
  assert.equal(during.fields.behind, 1);
  during.leave();
  open();
  await Promise.all(handed);
  const after = enterCall("tools/call:write", Date.now());
  assert.equal(after.fields.behind, 0);
  after.leave();
  assert.equal(typeof ctx.passThroughOnException, "function");
});
