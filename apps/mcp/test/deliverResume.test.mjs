import test from "node:test";
import assert from "node:assert/strict";
import { askOf } from "../../../infra/bot-runner/src/asks.js";
import { enqueue } from "../../../infra/bot-runner/src/ledger.js";
import { deliverResume } from "../src/botRunner/deliverResume.js";

const card = "bots/alex/builder/about.md";
function fixture(lines = {}) {
  let queue = [];
  const calls = [];
  const session = { workspaceId: "workspace", workspaceSlug: "team" };
  const env = {
    CONTEXT_BOT_RUNNER: "on",
    CONTEXT_UNIFIED_INBOX: "team",
    BOT_RUNNER: {
      async fetch(url, request) {
        assert.equal(url, "https://bot-runner/deliver");
        const ask = askOf("/deliver", request.body);
        assert.ok(ask);
        calls.push(ask);
        queue = enqueue(queue, ask.item);
        return Response.json({ ok: true });
      },
    },
  };
  const store = {
    env,
    actor: { workspaceId: "workspace" },
    treeEntries: async () => [{ key: card }],
    treeFacts: async ({ ask }) => ask === "jobs"
      ? { served: true, jobs: { areas: "areas" }, roots: [] }
      : { served: true, props: [{ path: card, props: JSON.stringify({
        properties: { kind: "agent", name: "Builder", mail_name: "builder", belongs_to: "@alex", runs_on: "cloudflare", ...lines },
      }) }] },
  };
  const resume = { owner: "Builder", project: "launch", step: "ship", key: "revision:1" };
  return { store, session, resume, calls, queue: () => queue };
}

test("a confirmed final-gate resume uses one urgent, scoped runner signal across retries", async () => {
  const f = fixture();
  const first = await deliverResume(f);
  assert.deepEqual(await deliverResume(f), first);
  assert.equal(f.queue().length, 1);
  assert.equal(f.calls[0].workspaceId, "workspace");
  assert.equal(f.calls[0].bot, "builder");
  assert.equal(f.calls[0].owner, "@alex");
  assert.equal(f.calls[0].urgent, true);
  assert.equal(f.calls[0].item.unified, "1");
  assert.equal(first.ok, true);
  await deliverResume({ ...f, resume: { ...f.resume, key: "revision:2" } });
  assert.equal(f.queue().length, 2);
});

test("the runner receives nothing for mismatched workspace or unknown owner", async () => {
  const f = fixture();
  await assert.rejects(deliverResume({ ...f, session: { ...f.session, workspaceId: "other" } }));
  await assert.rejects(deliverResume({ ...f, resume: { ...f.resume, owner: "unknown" } }));
  assert.equal(f.calls.length, 0);
});

test("a failed acknowledgement leaves the resume retryable", async () => {
  const f = fixture();
  f.store.env.BOT_RUNNER.fetch = async () => Response.json({ ok: true }, { status: 503 });
  await assert.rejects(deliverResume(f), /not confirmed/);
});

test("a workspace outside the unified rollout sends no wake", async () => {
  const f = fixture();
  f.store.env.CONTEXT_UNIFIED_INBOX = "different";
  await assert.rejects(deliverResume(f), /unavailable/);
  assert.equal(f.calls.length, 0);
});

test("a bot on Tex's system: a Tex that can't be asked leaves the resume retryable and the box untold; one on another engine is the box's", async () => {
  const lost = fixture({ system: "tex", harness: "pi" });
  lost.store.env.TEXTING = { botRun: async () => ({}), runWired: async () => { throw new Error("lost"); } };
  await assert.rejects(deliverResume(lost), /not confirmed/);
  assert.equal(lost.calls.length, 0);
  const off = fixture({ system: "tex", harness: "pi" });
  off.store.env.TEXTING = { runWired: async () => ({ on: false }) };
  // Our own models have no box, so with Tex off there is nobody to tell, as before.
  await assert.rejects(deliverResume(off), /not confirmed/);
  assert.equal(off.calls.length, 0);
  const box = fixture({ system: "tex", harness: "claude-code" });
  box.store.env.TEXTING = lost.store.env.TEXTING;
  assert.equal((await deliverResume(box)).ok, true);
  assert.equal(box.calls.length, 1);
});
