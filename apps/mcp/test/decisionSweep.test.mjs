import test from "node:test";
import assert from "node:assert/strict";
import { decisionReviews, scheduleDecisionSweep } from "../src/approvals/decisionSweep.js";

function fixture() {
  const tasks = [];
  const attempts = [];
  const session = {
    workspaceId: "work", actorUserId: "user", actorClientId: "context_bot_runner_builder",
    grantId: "grant", scopes: ["context:read", "context:write"],
  };
  const store = {
    env: { CONTEXT_AUTHORITY_PREVIEW: "on" },
    actor: { workspaceId: "work", userId: "user", clientId: session.actorClientId, grantId: "grant" },
    objectReading: {
      workspaceId: "work", userId: "user", home: "object", scope: "team",
      client: { pendingDecisions: async ({ limit }) => {
        assert.equal(limit, 4);
        return [null, ...["one", "two", "three", "four", "five"].map((decisionId) => ({ decisionId }))];
      } },
    },
    defer: (work) => tasks.push(work),
  };
  const options = {
    session, store, bot: "builder",
    retry: async (usedSession, usedStore, { action, id }) => {
      assert.equal(usedSession, session);
      assert.equal(usedStore, store);
      assert.equal(action, "retry");
      attempts.push(id);
      if (id === "one") throw new Error("private storage details");
    },
  };
  return { tasks, attempts, options, store, session };
}

test("a bound runner queues one bounded background sweep and retries past a refusal", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const f = fixture();
  assert.equal(scheduleDecisionSweep(f.options), undefined);
  scheduleDecisionSweep(f.options);
  assert.equal(f.tasks.length, 1);
  assert.deepEqual(f.attempts, []);
  assert.equal(await f.tasks[0](), undefined);
  assert.deepEqual(f.attempts, ["one", "two", "three"]);
  assert.deepEqual(warn.mock.calls.map(({ arguments: args }) => args.map(JSON.parse)), [
    [{ event: "authority_runner_failed", operation: "retry_decision", reason: "other", decision: "one" }],
  ]);
});

test("unbound, mismatched, helper, read-only or disabled requests schedule nothing", () => {
  const f = fixture();
  scheduleDecisionSweep({ ...f.options, bot: "other" });
  scheduleDecisionSweep({ ...f.options, session: { ...f.session, workspaceId: "other" } });
  scheduleDecisionSweep({ ...f.options, session: { ...f.session, helper: {} } });
  scheduleDecisionSweep({ ...f.options, session: { ...f.session, scopes: ["context:read"] } });
  f.store.env.CONTEXT_AUTHORITY_PREVIEW = "off";
  scheduleDecisionSweep(f.options);
  assert.equal(f.tasks.length, 0);
});

test("review discovery uses the bound runner's authority scope and isolates failures", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const f = fixture();
  const reviews = [{ id: "review", version: 1 }];
  let calls = 0;
  const read = async (session, store, args) => {
    calls++;
    assert.equal(session, f.session);
    assert.equal(store, f.store);
    assert.deepEqual(args, { action: "runner_reviews", bot: "builder" });
    return { reviews, chart: { body: "not inbox metadata" } };
  };
  assert.deepEqual(await decisionReviews({ ...f.options, read }), reviews);
  assert.deepEqual(await decisionReviews({ ...f.options, bot: "different", read }), []);
  assert.deepEqual(await decisionReviews({ ...f.options, read: async () => { throw Error("unavailable"); } }), []);
  assert.equal(calls, 1);
  assert.deepEqual(warn.mock.calls.map(({ arguments: args }) => args.map(JSON.parse)), [
    [{ event: "authority_runner_failed", operation: "read_reviews" }],
  ]);
});

test("an unavailable pending list emits a sanitized warning without rejecting check-in", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const f = fixture();
  f.store.objectReading.client.pendingDecisions = async () => {
    throw new Error("private storage details");
  };
  scheduleDecisionSweep(f.options);
  await f.tasks[0]();
  assert.deepEqual(f.attempts, []);
  assert.deepEqual(warn.mock.calls.map(({ arguments: args }) => args.map(JSON.parse)), [
    [{ event: "authority_runner_failed", operation: "list_pending" }],
  ]);
});

test("no actionable runner reviews skip the organization scan on the default path", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const f = fixture();
  const client = f.store.objectReading.client;
  client.mail = { bound: async () => ({ served: true, bots: [{ bot: "builder" }] }) };
  let queries = 0;
  client.hasDecisionReview = async ({ actors, grantId, now }) => {
    queries++;
    assert.deepEqual(actors, ["builder"]);
    assert.equal(grantId, "grant");
    assert.equal(typeof now, "number");
    return false;
  };
  // The store does not implement organization file listing or reads.
  assert.deepEqual(await decisionReviews(f.options), []);
  assert.equal(queries, 1);
  assert.equal(warn.mock.calls.length, 0);
});
