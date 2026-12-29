import { test } from "node:test";
import assert from "node:assert/strict";
import { interactionOf, createInteractions, expectedResponse } from "../packages/sdk/index.js";

test("same request, same expectation across media and participants", () => {
  for (const [topic, kind] of [
    ["@Ada could you fix the login?", "work"],
    ["May we turn on conversion?", "approval"],
    ["Is the preview working?", "response"],
    ["Revive or archive the project?", "decision"],
    ["Which version should we use?", "decision"],
    ["Can I deploy this?", "approval"],
    ["Please answer yes or no: may we send it?", "approval"],
    ["Can you tell me when it shipped?", "response"],
    ["Press Sync now once", "work"],
    ["Can you press Sync now and tell me what happens?", "work"],
    ["Yes or no, may the assistant test this?", "approval"],
    ["May the bot check the preview?", "approval"],
    ["Four checks only a person can run. 1) Tell me what happens.", "work"],
    ["What time can you meet to test the build?", "response"],
    ["When can you run tests?", "response"],
    ["Any thoughts?", "response"],
  ]) for (const source of ["mail", "comment", "project", "lifecycle"]) {
    const value = interactionOf({ ask: "ob-1", topic, source, waiting_on: "@ada" });
    assert.equal(value.id, "ob-1");
    assert.equal(value.expects, kind, topic);
    assert.equal(value.next, "answer");
    assert.equal(value.to, "@ada");
  }
});

test("formal decisions outrank inference, which cannot approve anything", () => {
  assert.equal(expectedResponse({ source: "review", expects: "work" }), "approval");
  assert.equal(expectedResponse({ expects: "decision", topic: "Deploy now" }), "decision");
  const row = { ask: "ob-7", source: "comment", key: "assignee", topic: "About", request: "May I ship?", approval: false };
  const ask = interactionOf(row);
  assert.equal(ask.body, row.request);
  assert.equal(ask.source, "project");
  assert.equal(ask.expects, "approval");
  assert.equal(row.approval, false);
  assert.equal(interactionOf({ ...row, key: "lifecycle:code" }).source, "lifecycle");
  assert.equal(interactionOf({ ...row, key: "finished", answer: "done", excerpt: "marked finished" }).body, "About");
  assert.equal(interactionOf({ ...row, interaction: ask, answer: "cant" }).next, "accept");
  assert.equal(interactionOf({ ...row, interaction: { ...ask, id: "ob-8", body: "wrong" } }).body, row.request);
});

test("SDK sends one existing command per gesture and preserves receipts", async () => {
  const calls = [];
  const api = createInteractions(async req => { calls.push(req); return { ok: true }; });
  await api.pending();
  await api.ask({ chat: "c", topic: "Check", text: "Which?", key: "k" });
  await api.answer({ ask: "ob-9", text: "Green" });
  await api.update({ thread: "t", text: "Working", key: "u" });
  await api.accept({ thread: "t" });
  await api.history("t");
  assert.deepEqual(calls, [{ ask: "asks" }, { start: { chat: "c", topic: "Check", text: "Which?", key: "k" } },
    { answerAsk: { ask: "ob-9", text: "Green" } }, { reply: { thread: "t", text: "Working", key: "u", update: true } },
    { accept: { thread: "t" } }, { ask: "thread", thread: "t" }]);
});

test("only explicit empty assignments lose their call to action", () => {
  const stale = request => interactionOf({ ask: "ob-1", key: "assignee", request }).stale;
  assert.equal(stale("None of the uploads work. Please fix."), undefined);
  assert.equal(stale("none — already answered"), true);
  assert.equal(stale("none"), true);
});
