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

/*
  `callOf` builds a call's name from the caller's own `method`, and from the tool name inside a `tools/call`, taking
  out the characters it does not want and cutting the rest to 48. Neither is checked against anything the gateway
  serves, so up to 48 characters of a name are the caller's to choose. On the caller's own start line that is their
  business, named beside their own workspace id. In `others` the same string is read as *another* workspace's call,
  in the one record that says what an isolate was running when the memory limit killed it — so a name no served call
  could have is listed as `other` rather than as itself.

  An hour on the clock, so the calls the tests above left open are forgotten first and these lists are only their own.
*/
const AN_HOUR = 60 * 60 * 1000;

test("a name no served call could have is listed as other, so one caller cannot plant names in another's start line", () => {
  const planted = enterCall("svc/prod-db.dump.started", AN_HOUR);
  const alsoPlanted = enterCall("tools/call:not-a-real-tool", AN_HOUR);
  const mine = enterCall("tools/call:write:mail", AN_HOUR);
  assert.deepEqual(mine.fields.others, ["other:0s", "other:0s"]);
  planted.leave();
  alsoPlanted.leave();
  mine.leave();
});

test("every name a served call can have is listed as itself", () => {
  const names = [
    "initialize",
    "ping",
    "tools/list",
    "tools/call",
    "notifications/initialized",
    "notifications/cancelled",
    "tools/call:read_notes",
    "tools/call:write:mail",
    "tools/call:tex_dev",
    "batch",
    "unparsed",
  ];
  const open = names.map((name) => enterCall(name, 2 * AN_HOUR));
  const next = enterCall("tools/call:search", 2 * AN_HOUR);
  assert.deepEqual(
    next.fields.others,
    names.map((name) => `${name}:0s`),
  );
  for (const entry of [...open, next]) entry.leave();
});
