import assert from "node:assert/strict";
import { test } from "node:test";

import { workspaceClient, isWorkspaceObjectKey } from "../src/workspaceStore/api.js";
import { DECISION_OPS, workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";

const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));

test("the workspace decision ledger saves a whole transition and rejects stale writers across restarts", { skip: !DatabaseSync }, async () => {
  const databases = new Map();
  const env = { WORKSPACE_STORE: {
    idFromName: (name) => name,
    get(name) {
      if (!databases.has(name)) databases.set(name, new DatabaseSync(":memory:"));
      const sql = { exec(query, ...binds) {
        const statement = databases.get(name).prepare(query);
        if (/^SELECT|RETURNING/.test(query)) return { toArray: () => statement.all(...binds) };
        statement.run(...binds);
        return { toArray: () => [] };
      } };
      const store = { rows: workspaceRows(sql), decisions: workspaceDecisionLedger(sql) };
      return { fetch: (request) => serveWorkspaceStore(store, request) };
    },
  } };
  const workspace = workspaceClient(env, "one");
  const decisionId = "vote-1";
  const record = { proposal: { subject: "Budget" }, ballots: [], outcome: null, pendingDelivery: [] };
  assert.deepEqual(await workspace.readDecision({ decisionId }), { ok: false, reason: "missing" });
  assert.deepEqual(await workspace.replaceDecision({ decisionId, expectedVersion: 1, record }), { ok: false, reason: "missing" });
  assert.deepEqual(await workspace.createDecision({ decisionId, record }), { ok: true, decision: { version: 1, record } });
  assert.deepEqual(await workspace.createDecision({ decisionId, record }), { ok: false, reason: "conflict" });

  const closed = { ...record, ballots: [{ voter: "owner", vote: "yes" }], outcome: "accepted", pendingDelivery: ["owner"] };
  const stale = { ...record, ballots: [{ voter: "owner", vote: "no" }] };
  const attempts = await Promise.all([
    workspace.replaceDecision({ decisionId, expectedVersion: 1, record: closed }),
    workspace.replaceDecision({ decisionId, expectedVersion: 1, record: stale }),
  ]);
  assert.equal(attempts.filter((result) => result.ok).length, 1);
  assert.deepEqual(attempts.find((result) => !result.ok), { ok: false, reason: "conflict" });
  const winner = attempts.find((result) => result.ok);
  assert.equal(winner.decision.version, 2);
  assert.deepEqual(await workspaceClient(env, "one").readDecision({ decisionId }), winner);
  assert.deepEqual(await workspaceClient(env, "two").readDecision({ decisionId }), { ok: false, reason: "missing" });
  assert.equal((await workspace.createDecision({ decisionId: "chart", record: { revision: "one" } })).ok, true);
  assert.deepEqual(await workspace.createDecision({ decisionId: "guarded", record, expectedChartVersion: 2 }), { ok: false, reason: "conflict" });
  assert.equal((await workspace.createDecision({ decisionId: "guarded", record, expectedChartVersion: 1 })).ok, true);
  assert.equal((await workspace.replaceDecision({ decisionId: "chart", expectedVersion: 1, record: { revision: "two" } })).ok, true);
  assert.deepEqual(await workspace.replaceDecision({ decisionId: "guarded", expectedVersion: 1, record: closed, expectedChartVersion: 1 }), { ok: false, reason: "conflict" });
  assert.deepEqual(await workspace.readDecision({ decisionId: "guarded" }), { ok: true, decision: { version: 1, record } });
  assert.equal((await workspace.replaceDecision({ decisionId: "guarded", expectedVersion: 1, record: closed, expectedChartVersion: 2 })).ok, true);
  const now = Date.now();
  for (const [id, nextAttemptAt] of [["later", now + 60000], ["second", now - 1000], ["first", now - 2000], ["idle", null]]) {
    assert.equal((await workspace.createDecision({ decisionId: id, record: { ...record, nextAttemptAt } })).ok, true);
  }
  assert.deepEqual(await workspace.pendingDecisions({ limit: 1 }), [{ decisionId: "first" }]);
  assert.deepEqual(await workspaceClient(env, "one").pendingDecisions({ limit: 2 }), [
    { decisionId: "second" }, { decisionId: "first" },
  ]);
  assert.deepEqual(await workspace.pendingDecisions({ limit: 1 }), [{ decisionId: "second" }]);
  assert.deepEqual(await workspace.readDecision({ decisionId: "first" }), {
    ok: true, decision: { version: 1, record: { ...record, nextAttemptAt: now - 2000 } },
  });
  assert.deepEqual(await workspaceClient(env, "two").pendingDecisions({ limit: 2 }), []);
  const scan = workspaceClient(env, "scan");
  const old = ["a", "b", "c", "d"];
  for (const decisionId of [...old, "new"]) {
    const nextAttemptAt = decisionId === "new" ? now - 1000 : now - 2000;
    assert.equal((await scan.createDecision({ decisionId, record: { ...record, nextAttemptAt } })).ok, true);
  }
  assert.deepEqual((await scan.pendingDecisions({ limit: 4 })).map(({ decisionId }) => decisionId), old);
  assert.deepEqual(
    (await workspaceClient(env, "scan").pendingDecisions({ limit: 4 })).map(({ decisionId }) => decisionId),
    ["new", "a", "b", "c"],
  );
  const reviewArgs = { actors: ["reviewer"], grantId: "reviewer-grant", now };
  assert.equal(await workspace.hasDecisionReview(reviewArgs), false);
  const reviewRecord = {
    proposal: { chartRevision: "2", project: "orbit", step: "check", area: "product", decision: "launch" },
    route: { status: "pending", eligible: ["reviewer", "other"] },
    deadline: now + 60000,
    ballots: [],
    nextAttemptAt: now + 60000,
  };
  assert.equal((await workspace.createDecision({ decisionId: "review", record: reviewRecord })).ok, true);
  assert.equal(await workspace.hasDecisionReview(reviewArgs), true);
  // The same test names the review's rule, so a runner's pass reads only that project (SUPA-274).
  assert.deepEqual(await workspace.decisionReviewCandidates(reviewArgs), {
    rules: [{ project: "orbit", step: "check", area: "product", decision: "launch" }], more: false,
  });
  assert.deepEqual(await workspace.decisionReviewCandidates({ ...reviewArgs, actors: ["unknown"] }), { rules: [], more: false });
  assert.equal(await workspace.hasDecisionReview({ ...reviewArgs, actors: ["unknown"] }), false);
  assert.equal(await workspace.hasDecisionReview({ ...reviewArgs, now: reviewRecord.deadline }), false);
  assert.deepEqual(await workspace.pendingDecisions({ limit: 1 }), [{ decisionId: "first" }]);
  assert.equal((await workspace.replaceDecision({ decisionId: "review", expectedVersion: 1,
    record: { ...reviewRecord, ballots: [{ actor: "other", grantId: "reviewer-grant" }] },
  })).ok, true);
  assert.equal(await workspace.hasDecisionReview(reviewArgs), false);
  assert.equal(await workspace.hasDecisionReview({ ...reviewArgs, actors: ["other"], grantId: "new-grant" }), false);
  assert.equal(await workspace.hasDecisionReview({ ...reviewArgs, grantId: "new-grant" }), true);
  assert.deepEqual(await workspace.decisionReviewCandidates(reviewArgs), { rules: [], more: false });
  assert.equal((await workspace.replaceDecision({ decisionId: "chart", expectedVersion: 2, record })).ok, true);
  assert.equal(await workspace.hasDecisionReview({ ...reviewArgs, grantId: "new-grant" }), false);
  assert.deepEqual(await workspace.decisionReviewCandidates({ ...reviewArgs, grantId: "new-grant" }), { rules: [], more: false });
  assert.equal(await workspaceClient(env, "two").hasDecisionReview(reviewArgs), false);
  const crossWorkspace = await env.WORKSPACE_STORE.get("workspace:one").fetch(new Request("https://workspace-store.internal/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: DECISION_OPS.READ })) },
    body: JSON.stringify({ workspaceId: "two", decisionId }),
  }));
  assert.equal(crossWorkspace.status, 422);
  assert.equal(isWorkspaceObjectKey(".context/decisions/vote-1"), false);
});

test("the due list leaves out decisions from an earlier chart, and only those (SUPA-203)", { skip: !DatabaseSync }, () => {
  const db = new DatabaseSync(":memory:");
  const ledger = workspaceDecisionLedger({ exec(query, ...binds) {
    const statement = db.prepare(query);
    if (/^SELECT|RETURNING/.test(query)) return { toArray: () => statement.all(...binds) };
    statement.run(...binds);
    return { toArray: () => [] };
  } });
  const due = (limit = 10) => ledger.pending(100, limit).map(({ decisionId }) => decisionId).sort();
  const decision = (chartRevision, more = {}) => ({ proposal: { chartRevision }, route: { status: "pending" }, delivery: "none", nextAttemptAt: 1, ...more });
  ledger.create("early", decision("1"));
  // No chart to compare with: still tried, as before.
  assert.deepEqual(due(), ["early"]);
  ledger.create("chart", { rules: ["a"] });
  ledger.create("unmarked", { nextAttemptAt: 2 });
  assert.deepEqual(due(), ["early", "unmarked"]);

  ledger.replace("chart", 1, { rules: ["b"] });
  for (const id of ["now-1", "now-2", "now-3"]) ledger.create(id, decision("2", { nextAttemptAt: 3 }));
  ledger.create("not-yet", decision("2", { nextAttemptAt: 101 }));
  const rows = () => db.prepare("SELECT * FROM ws_decisions ORDER BY id").all();
  const before = rows();
  assert.deepEqual(due(), ["now-1", "now-2", "now-3", "unmarked"]);
  // Small batches still go round every due decision, and never reach the one left out.
  const seen = [due(1), due(1), due(1), due(1)].flat().sort();
  assert.deepEqual(seen, ["now-1", "now-2", "now-3", "unmarked"]);
  // Listing writes to no decision.
  assert.deepEqual(rows(), before);

  // The first chart put back is version 3, so what was opened under version 1 stays out.
  ledger.replace("chart", 2, { rules: ["a"] });
  assert.deepEqual(due(), ["unmarked"]);
});

test("the approvals a chart leaves undelivered are those opened under it and still waiting (SUPA-203)", { skip: !DatabaseSync }, () => {
  const db = new DatabaseSync(":memory:");
  const ledger = workspaceDecisionLedger({ exec(query, ...binds) {
    const statement = db.prepare(query);
    if (/^SELECT|RETURNING/.test(query)) return { toArray: () => statement.all(...binds) };
    statement.run(...binds);
    return { toArray: () => [] };
  } });
  const add = (id, chartRevision, status, delivery, nextAttemptAt = 1) =>
    ledger.create(id, { proposal: { chartRevision }, route: { status }, delivery, nextAttemptAt });
  add("a-pending", "2", "approved", "pending");
  add("b-queued", "2", "approved", "queued");
  add("c-older", "1", "approved", "queued");
  add("d-open", "2", "pending", "none");
  add("e-held", "2", "approved", "held", null);
  add("f-done", "2", "approved", "acknowledged", null);
  assert.deepEqual(ledger.undelivered(2).map((row) => ({ ...row })), [{ id: "a-pending", delivery: "pending" }, { id: "b-queued", delivery: "queued" }]);
  assert.deepEqual(ledger.undelivered(3), []);
});

test("the control plane door refuses decision ledger calls even with a workspace ticket", async () => {
  const secret = "test-secret";
  const controlPlane = { openTexStoreTicket: async () => ({ workspaceId: "one", owners: [] }) };
  for (const op of Object.values(DECISION_OPS)) {
    const request = new Request("https://gateway/internal/workspace-store", {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "x-workspace-ticket": "ticket",
        "x-tex-call": encodeURIComponent(JSON.stringify({ op })),
      },
    });
    const response = await handleWorkspaceStoreDoor(request, { GATEWAY_SECRET: secret }, { controlPlane });
    assert.equal(response.status, 403, op);
  }
});
