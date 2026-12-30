import assert from "node:assert/strict";
import { test } from "node:test";
import { validCommand, validEvent, validEffect } from "../../../packages/shared/src/texContract/threadV1.cjs";

const thread = { storeId: "home", id: "thread" };
const target = { thread, requestId: "ask", revision: 2, ownerEpoch: 1 };
const item = { id: "check", text: "Check access", state: "blocked", blocker: "Awaiting response" };
const status = { v: 1, commandId: "save", op: "thread_status", target, items: [item], expectedChecklistRevision: 0 };

test("thread v1 rejects ambiguous, stale-format or incomplete commands", () => {
  assert.ok(validCommand(status));
  for (const change of [{ v: 2 }, { target: thread }, { commandId: "" }, { op: "other" }, { actor: thread },
    { items: [item, item] }, { items: [{ ...item, blocker: undefined }] }, { expectedChecklistRevision: -1 }]) {
    assert.equal(validCommand({ ...status, ...change }), false);
  }
  const start = { v: 1, commandId: "ask", op: "start", origin: thread, intentId: "one", instructions: "Check access", destination: { mode: "reuse", thread } };
  assert.ok(validCommand(start));
  assert.equal(validCommand({ ...start, destination: { ...start.destination, title: "new" } }), false);
});

test("thread v1 events and effects retain origin and ownership", () => {
  const event = { v: 1, eventId: "event", thread, sequence: 1, at: new Date().toISOString(), kind: "resume", actor: thread, source: thread, audience: thread };
  const effect = { operationId: "send", target, purpose: "final", outcomeId: "reply", destination: thread, payload: thread, state: "uncertain" };
  assert.ok(validEvent(event));
  assert.ok(validEffect(effect));
  assert.equal(validEvent({ ...event, source: undefined }), false);
  assert.equal(validEffect({ ...effect, target: { ...target, ownerEpoch: undefined } }), false);
});
