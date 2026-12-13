// The run that carries a Lab test chat's calls between Tex's Worker and a pull request's preview (lab-bridge.mjs).
// Fake ids, tokens and origins only.
//
// Sabotage (temporary local edits, reverted, 2026-12-13):
//   lab-bridge.mjs main() taking any https origin for the preview      "only this pull request's texting Worker" fails
//   lab-bridge.mjs carry() stopping at the first 5xx                     "a passing 500 is tried again" fails

import { test } from "node:test";
import assert from "node:assert/strict";
import { carry, main, PRODUCTION_ORIGIN } from "./lab-bridge.mjs";

const BRIDGE = "0123456789abcdef0123456789abcdef";

test("the carry loop stops on a wrong pull request, a refusal, or a reset", async () => {
  const run = async (answers) => {
    const queue = [...answers];
    return await carry({ pr: 12, prod: async () => queue.shift() ?? { status: 200, answer: { stop: true } }, preview: async () => ({ status: 200, answer: {} }), log: () => {}, sleep: async () => {} });
  };
  const before = process.exitCode;
  assert.equal(await run([{ status: 200, answer: { pr: 13, calls: [] } }]), 0);
  assert.equal(process.exitCode, 1);
  process.exitCode = before;
  assert.equal(await run([{ status: 200, answer: { refused: "another run holds this test chat" } }]), 0);
  assert.equal(await run([{ status: 200, answer: { pr: 12, calls: [{ n: 1, body: { op: "get" } }] } }, { status: 200, answer: { stop: true } }]), 1);
  assert.equal(await run([{ status: 500 }, { status: 200, answer: { pr: 12, calls: [{ n: 1, body: { op: "get" } }] } }]), 1, "a passing 500 is tried again");
  assert.equal(await run([{ status: 500 }, { status: 500 }, { status: 500 }, { status: 500 }, { status: 200, answer: { pr: 12, calls: [{ n: 1, body: {} }] } }]), 0);
});

test("each call goes to the preview and its answer back to the mailbox, with the mailbox named", async () => {
  const sent = [];
  const queue = [{ status: 200, answer: { pr: 12, calls: [{ n: 7, body: { op: "send", text: "hi" } }] } }];
  const carried = await carry({
    pr: 12,
    prod: async (body) => {
      sent.push(body);
      return body.op === "take" ? (queue.shift() ?? { status: 200, answer: { stop: true } }) : { status: 200, answer: {} };
    },
    preview: async (body) => ({ status: 201, answer: { echoed: body.text } }),
    log: () => {},
    sleep: async () => {},
  });
  assert.equal(carried, 1);
  assert.deepEqual(sent.find((b) => b.op === "answer"), { op: "answer", n: 7, status: 201, answer: { echoed: "hi" } });
});

test("the mailbox is Tex's Worker on tex.lc", () => {
  assert.equal(PRODUCTION_ORIGIN, "https://tex.lc");
});

test("only this pull request's texting Worker, a preview key and a mailbox id are taken", async () => {
  const good = { PR: "12", BRIDGE, PREVIEW_AGENT_ORIGIN: "https://context-agent-pr12.example.workers.dev", CONVEX_DEPLOY_KEY: "preview:fake|key" };
  const never = async () => { throw new Error("must not be reached"); };
  const deps = { fetchImpl: never, previewGrant: never, find: never, log: () => {} };
  await assert.rejects(main({ ...good, PR: "x" }, deps), /PR must be/);
  await assert.rejects(main({ ...good, BRIDGE: "nope" }, deps), /BRIDGE must be/);
  await assert.rejects(main({ ...good, PREVIEW_AGENT_ORIGIN: "https://context-agent-pr13.example.workers.dev" }, deps), /preview texting Worker/);
  await assert.rejects(main({ ...good, PREVIEW_AGENT_ORIGIN: "https://context-mcp-pr12.example.workers.dev" }, deps), /preview texting Worker/);
  await assert.rejects(main({ ...good, PREVIEW_AGENT_ORIGIN: "https://context-agent-pr12.example.com" }, deps), /preview texting Worker/);
  await assert.rejects(main({ ...good, CONVEX_DEPLOY_KEY: "prod:fake" }, deps), /preview deploy key/);
});
