import assert from "node:assert/strict";
import { test } from "node:test";
import { decisionBindings } from "../src/apps/bindings/decisions.js";
import { NO_PROJECTS_APP } from "../src/approvals/noProjects.js";
import { decisionRow } from "../src/projects/rules.js";
import { DatabaseSync, chart, fixture, gate } from "./helpers/authorityFixture.mjs";

test(
  "authority persists a human ruling and keeps the unrelated Finance wait through retries",
  { skip: !DatabaseSync },
  async () => {
    const { act, content, writes, calls, readFeedback, hidePolicy } = fixture();
    assert.equal((await act({ action: "configure", expectedVersion: 0, chart })).version, 1);
    const opened = await act({ action: "open", ...gate });
    assert.equal(opened.subject, "Review");
    assert.equal(opened.owner, "Ops");
    await assert.rejects(
      act({
        action: "vote",
        id: opened.id,
        expectedVersion: opened.version,
        position: "finance",
        outcome: "approve",
        reason: "Outside authority",
      }),
    );
    const approved = await act({
      action: "vote",
      id: opened.id,
      expectedVersion: opened.version,
      position: "lead",
      outcome: "approve",
      reason: "Ready to launch",
    });
    assert.equal(approved.status, "approved");
    assert.equal(approved.delivery, "held");
    assert.match(content(), /Review,active,Ops,Finance,launch,launch,/);
    assert.match(content(), /next,Publish,waiting,Ops,,,,/);
    const retried = await act({ action: "retry", id: opened.id, expectedVersion: approved.version });
    assert.equal(retried.status, "approved");
    assert.equal(retried.delivery, "held");
    assert.equal(writes(), 1);
    assert.equal(calls.length, 0);
    const { head, target } = decisionRow(content(), gate.step);
    const [receipt, pointer] = target.cells[head.indexOf("link")].split("\n");
    assert.match(receipt, /^decision-[0-9a-f-]+ resume=$/);
    const prefix = "Read decision feedback with manage ";
    assert.ok(pointer.startsWith(prefix));
    const args = JSON.parse(pointer.slice(prefix.length));
    assert.deepEqual(args, { action: "project_authority", args: { action: "read", id: opened.id } });
    assert.doesNotMatch(content(), /Ready to launch|Outside authority|eligible_positions/);
    const read = await readFeedback(args);
    assert.equal(read.isError, undefined, read.content[0].text);
    assert.deepEqual(JSON.parse(read.content[0].text).feedback, [
      { position: "lead", outcome: "approve", reason: "Ready to launch" },
    ]);
    hidePolicy();
    const denied = await readFeedback(args);
    assert.equal(denied.isError, true);
    assert.doesNotMatch(denied.content[0].text, /Ready to launch/);
  },
);

test(
  "authenticated votes honor the ledger version and a lost wake acknowledgement is retryable",
  { skip: !DatabaseSync },
  async () => {
    const { act, review, other, content, writes, calls, queue } = fixture("launch");
    await act({ action: "configure", expectedVersion: 0, chart });
    const opened = await act({ action: "open", ...gate });
    assert.equal(opened.subject, "Review");
    assert.equal(opened.owner, "Ops");
    const vote = { action: "vote", id: opened.id, expectedVersion: opened.version, outcome: "approve" };
    const pending = await review({ ...vote, position: "reviewer" });
    assert.equal(pending.status, "pending");
    assert.equal(writes(), 0);
    await assert.rejects(other({ ...vote, position: "other" }));
    assert.equal(calls.length, 0);
    await assert.rejects(other({ ...vote, position: "other", expectedVersion: pending.version }), /not confirmed/);
    assert.equal(writes(), 1);
    assert.match(content(), /Review,active,Ops,,launch,launch,/);
    const queued = await act({ action: "read", id: opened.id });
    assert.equal(queued.status, "approved");
    assert.equal(queued.delivery, "queued");
    const retried = await act({ action: "retry", id: opened.id, expectedVersion: queued.version });
    assert.equal(retried.delivery, "acknowledged");
    assert.equal(writes(), 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].bot, "ops");
    assert.equal(calls[0].item.version, calls[1].item.version);
    assert.equal(queue().length, 1);
  },
);

test("a lost acknowledgement cannot bypass a new hold", { skip: !DatabaseSync }, async () => {
  const { act, addHold, calls } = fixture("launch");
  await act({ action: "configure", expectedVersion: 0, chart });
  const { id, version } = await act({ action: "open", ...gate });
  await assert.rejects(
    act({ action: "vote", position: "lead", id, expectedVersion: version, outcome: "approve" }),
    /not confirmed/,
  );
  addHold();
  const result = await act({ action: "retry", id });
  assert.equal(result.delivery, "held");
  assert.equal(calls.length, 1);
});
test(
  "discovery excludes voters who already signed and records teaching feedback",
  { skip: !DatabaseSync },
  async () => {
    const { act, review, other } = fixture();
    await act({ action: "configure", expectedVersion: 0, chart });
    const { id, version } = await act({ action: "open", ...gate });
    assert.deepEqual((await review({ action: "chart" })).reviews[0].positions, ["reviewer"]);
    const vote = await review({
      action: "vote",
      position: "reviewer",
      id,
      expectedVersion: version,
      outcome: "decline",
      reason: "Missing forecast",
    });
    assert.equal(vote.nextHuman, "lead");
    assert.deepEqual((await other({ action: "chart" })).reviews, []);
    assert.equal((await act({ action: "chart" })).reviews[0].feedback[0].reason, "Missing forecast");
  },
);

test("runner review discovery rechecks a live candidate against policy visibility", { skip: !DatabaseSync }, async () => {
  const { act, runnerReviews, hidePolicy } = fixture();
  await act({ action: "configure", expectedVersion: 0, chart });
  assert.deepEqual(await runnerReviews(), []);
  const { id } = await act({ action: "open", ...gate });
  assert.deepEqual((await runnerReviews()).map((review) => [review.id, review.positions]), [[id, ["reviewer"]]]);
  hidePolicy();
  assert.deepEqual(await runnerReviews(), []);
});

test("a review pass reads a project's lifecycle sheet once, however many rules and checks ask", { skip: !DatabaseSync }, async () => {
  const { act, runnerReviews, lifecycleGets } = fixture();
  // Two rules on one project: each checks access and then reads its step, four sheet reads before the pass shared one.
  const twoRules = { ...chart, rules: [gate, { ...gate, step: "next" }] };
  await act({ action: "configure", expectedVersion: 0, chart: twoRules });
  const { id } = await act({ action: "open", ...gate });
  const before = lifecycleGets();
  assert.deepEqual((await runnerReviews()).map((review) => [review.id, review.positions]), [[id, ["reviewer"]]]);
  assert.equal(lifecycleGets() - before, 1);
  // A second pass reads afresh: nothing is held between passes.
  await runnerReviews();
  assert.equal(lifecycleGets() - before, 2);
});

test("with mcp.review-sheet-once off, each rule's checks read the sheet themselves (the rollback)", { skip: !DatabaseSync }, async () => {
  const { act, runnerReviews, lifecycleGets } = fixture("Finance", []);
  const twoRules = { ...chart, rules: [gate, { ...gate, step: "next" }] };
  await act({ action: "configure", expectedVersion: 0, chart: twoRules });
  const { id } = await act({ action: "open", ...gate });
  const before = lifecycleGets();
  assert.deepEqual((await runnerReviews()).map((review) => [review.id, review.positions]), [[id, ["reviewer"]]]);
  assert.ok(lifecycleGets() - before > 1);
});

test("with mcp.authority-markdown-reads on, a review pass reads the stored sheet alone and finds the same decision", { skip: !DatabaseSync }, async () => {
  const { act, runnerReviews, lifecycleGets, lifecycleHeads } = fixture("Finance", ["mcp.review-sheet-once", "mcp.authority-markdown-reads"]);
  await act({ action: "configure", expectedVersion: 0, chart });
  // Opened through `read_note` (an action that writes): the decision id hashes that read's etag.
  const { id } = await act({ action: "open", ...gate });
  const heads = lifecycleHeads();
  const gets = lifecycleGets();
  // The pass reads the stored text alone, so the etag, and the id hashed from it, are the same.
  assert.deepEqual((await runnerReviews()).map((review) => [review.id, review.positions]), [[id, ["reviewer"]]]);
  assert.equal(lifecycleGets() - gets, 1);
  // `read_note` asks whether the note is there before reading it; the stored-text read does not.
  assert.equal(lifecycleHeads() - heads, 0);
});

test("without mcp.authority-markdown-reads, a review pass reads the sheet through read_note (the rollback)", { skip: !DatabaseSync }, async () => {
  const { act, runnerReviews, lifecycleHeads } = fixture("Finance", ["mcp.review-sheet-once"]);
  await act({ action: "configure", expectedVersion: 0, chart });
  const { id } = await act({ action: "open", ...gate });
  const heads = lifecycleHeads();
  assert.deepEqual((await runnerReviews()).map((review) => [review.id, review.positions]), [[id, ["reviewer"]]]);
  assert.ok(lifecycleHeads() - heads > 0);
});

test("a queued approval cannot wake after the chart changes during retry", { skip: !DatabaseSync }, async () => {
  const { act, onLifecycleRead, calls, writes, setPositions } = fixture("launch");
  await act({ action: "configure", expectedVersion: 0, chart });
  const { id, version } = await act({ action: "open", ...gate });
  await assert.rejects(
    act({ action: "vote", position: "lead", id, expectedVersion: version, outcome: "approve" }),
    /not confirmed/,
  );
  // First read judges access, second read revalidates the lifecycle receipt.
  const revised = {
    ...chart,
    positions: chart.positions.map((position) =>
      position.id === "finance" ? { ...position, actor: "replacement-finance" } : position,
    ),
  };
  onLifecycleRead(2, () => {
    setPositions(revised.positions);
    return act({ action: "configure", expectedVersion: 1, chart: revised });
  });
  await assert.rejects(act({ action: "retry", id }), /stale/);
  assert.equal(calls.length, 1);
  assert.equal(writes(), 1);
});

/** The lines `console.warn` was given, parsed. */
const linesOf = (warn) => warn.mock.calls.map(({ arguments: [line] }) => JSON.parse(line));

test("an approval a new chart leaves undelivered is reported once, then never retried or changed (SUPA-203)", { skip: !DatabaseSync }, async (t) => {
  const { act, sweep, calls, writes, client } = fixture("launch");
  await act({ action: "configure", expectedVersion: 0, chart });
  const { id, version } = await act({ action: "open", ...gate });
  // Approved and written to the sheet, but its owner's wake was lost, so it stays queued for the sweep.
  await assert.rejects(act({ action: "vote", position: "lead", id, expectedVersion: version, outcome: "approve" }), /not confirmed/);
  const kept = await client.readDecision({ decisionId: id });
  const warn = t.mock.method(console, "warn", () => {});
  // A publish that is refused leaves nothing behind, so it reports nothing.
  assert.equal((await client.replaceDecision({ decisionId: "chart", expectedVersion: 7, record: {} })).ok, false);
  assert.deepEqual(linesOf(warn), []);
  await act({ action: "configure", expectedVersion: 1, chart: { ...chart, rules: [] } });
  const reported = [{ event: "decisions_left_behind", chartVersion: 1, count: 1, decisions: [{ decision: id.slice(0, 14), delivery: "queued" }] }];
  assert.deepEqual(linesOf(warn), reported);
  assert.doesNotMatch(JSON.stringify(linesOf(warn)), /orbit|launch|Review|Ops/);

  const later = Date.now() + 120000;
  t.mock.method(Date, "now", () => later);
  await sweep();
  await sweep();
  // The first chart published again is a new version, so the decision stays left behind and is not reported again.
  await act({ action: "configure", expectedVersion: 2, chart });
  await sweep();
  assert.deepEqual(linesOf(warn), reported);
  await assert.rejects(act({ action: "retry", id }), /stale/);
  // Nothing is settled: the same record at the same version, no wake, no write to the sheet.
  assert.deepEqual(await client.readDecision({ decisionId: id }), kept);
  assert.equal(calls.length, 1);
  assert.equal(writes(), 1);
});

test("a new chart leaves an unanswered decision out of the sweep, with nothing to report (SUPA-203)", { skip: !DatabaseSync }, async (t) => {
  const { act, sweep, client } = fixture("launch");
  await act({ action: "configure", expectedVersion: 0, chart });
  const { id } = await act({ action: "open", ...gate });
  const kept = await client.readDecision({ decisionId: id });
  const warn = t.mock.method(console, "warn", () => {});
  await act({ action: "configure", expectedVersion: 1, chart });
  const later = kept.decision.record.deadline + 1000;
  t.mock.method(Date, "now", () => later);
  assert.deepEqual(await client.pendingDecisions({ limit: 4 }), []);
  await sweep();
  assert.deepEqual(linesOf(warn), []);
  assert.deepEqual(await client.readDecision({ decisionId: id }), kept);
});

test("a decision under the live chart whose project sheet is gone is still retried, and warned about, on every sweep (SB-098)", { skip: !DatabaseSync }, async (t) => {
  const { act, sweep, client, hideSheet } = fixture("launch");
  await act({ action: "configure", expectedVersion: 0, chart });
  const { id } = await act({ action: "open", ...gate });
  const kept = await client.readDecision({ decisionId: id });
  hideSheet();
  const warn = t.mock.method(console, "warn", () => {});
  const later = kept.decision.record.deadline + 1000;
  t.mock.method(Date, "now", () => later);
  await sweep();
  await sweep();
  const line = {
    event: "authority_runner_failed", operation: "retry_decision", reason: "sheet_unavailable",
    decision: id.slice(0, 14), state: "pending", delivery: "none", chart: "current", openedAt: kept.decision.record.proposal.openedAt,
  };
  assert.deepEqual(linesOf(warn), [line, line]);
  assert.deepEqual(await client.readDecision({ decisionId: id }), kept);
});

test("a note edit during voting invalidates the vote before it is recorded", { skip: !DatabaseSync }, async () => {
  const { act, onLifecycleRead, calls, writes, setPositions } = fixture();
  await act({ action: "configure", expectedVersion: 0, chart });
  const opened = await act({ action: "open", ...gate });
  onLifecycleRead(1, () => setPositions(chart.positions.map((p) =>
    p.id === "lead" ? { ...p, actor: "replacement" } : p)));
  await assert.rejects(act({ action: "vote", position: "lead", id: opened.id, expectedVersion: opened.version, outcome: "approve" }), /stale/);
  setPositions(chart.positions);
  const original = await act({ action: "read", id: opened.id });
  assert.equal(original.version, opened.version);
  assert.equal(writes(), 0);
  assert.equal(calls.length, 0);
});

test("position reviews run through project_authority as the session's own principal (SUPA-236)", { skip: !DatabaseSync }, async () => {
  const { act, review, other, client } = fixture();
  // The seat's mail list is stubbed; reviews are the real store's, over the same position notes.
  client.positionInbox = async () => ({ served: true, threads: [] });
  assert.equal((await act({ action: "configure", expectedVersion: 0, chart })).version, 1);
  // The reviewer bot asks the lead's position; nothing in the arguments names who acts.
  const asked = await review({ action: "request", position: "reviewer", topic: "Launch copy", revision: 1, require: [{ position: "lead" }], holds: ["finance"] });
  assert.equal(asked.ok, true, JSON.stringify(asked));
  assert.match(asked.id, /^rv-[a-f0-9]{32}$/);
  assert.deepEqual(asked.owed, ["lead"]);
  // Another bot cannot request as the reviewer's position, read the review, or vote as the lead.
  assert.deepEqual(await other({ action: "request", position: "reviewer", topic: "x", revision: 1, require: [{ position: "lead" }] }), { ok: false, error: "access" });
  assert.deepEqual(await other({ action: "read", id: asked.id }), { ok: false, error: "access" });
  assert.deepEqual(await other({ action: "vote", id: asked.id, position: "lead", revision: 1, outcome: "approve" }), { ok: false, error: "access" });
  // The lead's holder sees it on their seat and decides it; the finance hold stays.
  const seat = await act({ action: "chart", position: "lead" });
  assert.deepEqual(seat.positionReviews.map((r) => r.topic), ["Launch copy"]);
  assert.equal((await act({ action: "vote", id: asked.id, position: "lead", revision: 2, outcome: "approve" })).error, "stale");
  const voted = await act({ action: "vote", id: asked.id, position: "lead", revision: 1, outcome: "approve", key: "k1" });
  assert.deepEqual([voted.status, voted.holds], ["approved", ["finance"]]);
  assert.deepEqual(await act({ action: "vote", id: asked.id, position: "lead", revision: 1, outcome: "approve", key: "k1" }), voted);
  assert.deepEqual((await review({ action: "read", id: asked.id })).signers, ["u for lead"]);
  assert.deepEqual((await act({ action: "chart", position: "lead" })).positionReviews, []);
  // Only the requester withdraws, and only before a decision: a second review the lead never decides.
  const second = await review({ action: "request", position: "reviewer", topic: "Pricing page", revision: 1, require: [{ position: "lead" }] });
  assert.deepEqual(await other({ action: "withdraw", id: second.id }), { ok: false, error: "access" });
  assert.deepEqual(await act({ action: "withdraw", id: second.id }), { ok: false, error: "access" });
  assert.deepEqual(await review({ action: "withdraw", id: asked.id }), { ok: false, error: "stale" });
  assert.deepEqual(await review({ action: "withdraw", id: second.id }), { ok: true, id: second.id, status: "withdrawn", holds: [] });
  assert.deepEqual((await act({ action: "chart", position: "lead" })).positionReviews, []);
  assert.equal((await act({ action: "vote", id: second.id, position: "lead", revision: 1, outcome: "approve" })).error, "stale");
  await assert.rejects(review({ action: "withdraw", id: "rv-not-a-real-id" }));
});

test("a position review asked under a policy carries its escalate_after (SUPA-236)", { skip: !DatabaseSync }, async () => {
  const { act, review, hidePolicy, client } = fixture();
  client.positionInbox = async () => ({ served: true, threads: [] });
  await act({ action: "configure", expectedVersion: 0, chart });
  const before = Date.now();
  const asked = await review({ action: "request", position: "reviewer", topic: "Launch copy", revision: 1, require: [{ position: "other" }], area: "product", decision: "launch" });
  assert.equal(asked.ok, true, JSON.stringify(asked));
  // product/launch says escalate_after: 30m; the store keeps the policy's name and timeout, never its text.
  assert.ok(asked.escalatesAt >= before + 30 * 60_000 && asked.escalatesAt <= Date.now() + 30 * 60_000);
  const seen = await review({ action: "read", id: asked.id });
  assert.deepEqual([seen.policy, seen.escalatesAt, seen.escalated], ["product/launch", asked.escalatesAt, []]);
  // Not yet due: the lead above has nothing on its seat.
  assert.deepEqual((await act({ action: "chart", position: "lead" })).positionReviews, []);
  // The manager reads a report's inbox; a report, or a peer under the same lead, cannot read the manager's or each other's.
  assert.equal((await act({ action: "chart", position: "reviewer" })).inbox.served, true);
  await assert.rejects(review({ action: "chart", position: "lead" }));
  await assert.rejects(review({ action: "chart", position: "other" }));
  // A policy that does not exist, a half-named one, or one the caller cannot read refuses the request.
  await assert.rejects(review({ action: "request", position: "reviewer", topic: "x", revision: 1, require: [{ position: "other" }], area: "product", decision: "nope" }), /Policy/);
  await assert.rejects(review({ action: "request", position: "reviewer", topic: "x", revision: 1, require: [{ position: "other" }], area: "product" }), /Policy|Invalid/);
  hidePolicy();
  await assert.rejects(review({ action: "request", position: "reviewer", topic: "x", revision: 1, require: [{ position: "other" }], area: "product", decision: "launch" }), /Policy/);
});

// SUPA-299: a bot that heads a seat reads that seat's inbox. A bound bot is never the workspace owner's human session,
// so before the parent-chain check only the seat's own holder could read it, and this test failed.
test("a bot manager reads its report's seat inbox; a peer bot cannot (SUPA-299)", { skip: !DatabaseSync }, async () => {
  const { act, review, other, client, setPositions } = fixture();
  const read = [];
  client.positionInbox = async ({ position }) => (read.push(position), { served: true, threads: [] });
  const team = { ...chart, positions: [...chart.positions, { id: "helper", kind: "bot", actor: "helper-bot", parent: "reviewer", areas: [] }] };
  setPositions(team.positions);
  assert.equal((await act({ action: "configure", expectedVersion: 0, chart: team })).version, 1);
  assert.equal((await review({ action: "chart", position: "helper" })).inbox.served, true);
  assert.deepEqual(read, ["helper"]);
  // A peer under the same lead, and the report reading up, are refused before the inbox is read.
  await assert.rejects(other({ action: "chart", position: "helper" }));
  await assert.rejects(other({ action: "chart", position: "reviewer" }));
  await assert.rejects(review({ action: "chart", position: "lead" }));
  assert.deepEqual(read, ["helper"]);
});

// SUPA-274: with one review open, every check-in of an eligible runner read the sheet of every rule's project
// (production `obj:ws.collab.read` in 22% of orients, p50 6.4 s). With `mcp.review-candidates-only` a pass reads only
// the rules the ledger has an open review for. Sheet-once is off here so each rule's reads are counted on their own.
test("a review pass reads only the rules with an open review (mcp.review-candidates-only)", { skip: !DatabaseSync }, async () => {
  const twoRules = { ...chart, rules: [gate, { ...gate, step: "next" }] };
  const passReads = async (flags) => {
    const { act, runnerReviews, lifecycleGets } = fixture("Finance", flags);
    await act({ action: "configure", expectedVersion: 0, chart: twoRules });
    assert.deepEqual(await runnerReviews(), []);
    const { id } = await act({ action: "open", ...gate });
    const before = lifecycleGets();
    assert.deepEqual((await runnerReviews()).map((review) => [review.id, review.positions]), [[id, ["reviewer"]]]);
    return lifecycleGets() - before;
  };
  const all = await passReads([]);
  const only = await passReads(["mcp.review-candidates-only"]);
  // One rule's checks (access, then its step) against both rules' checks.
  assert.equal(only, 2);
  assert.equal(all, 4);
});

test("a runner with no open review reads no sheet (mcp.review-candidates-only)", { skip: !DatabaseSync }, async () => {
  const { act, runnerReviews, lifecycleGets } = fixture("Finance", ["mcp.review-candidates-only", "mcp.review-sheet-once"]);
  await act({ action: "configure", expectedVersion: 0, chart });
  const before = lifecycleGets();
  assert.deepEqual(await runnerReviews(), []);
  assert.equal(lifecycleGets() - before, 0);
});

test("without the Projects app, a project's decision is refused by name and position reviews carry on (SUPA-542)", { skip: !DatabaseSync }, async (t) => {
  const { act, review, runnerReviews, readFeedback, writes, client } = fixture();
  client.positionInbox = async () => ({ served: true, threads: [] });
  await act({ action: "configure", expectedVersion: 0, chart });
  const opened = await act({ action: "open", ...gate });
  assert.equal((await runnerReviews()).length, 1);

  const { projects } = decisionBindings;
  t.after(() => { decisionBindings.projects = projects; });
  delete decisionBindings.projects;
  const warn = t.mock.method(console, "warn", () => {});

  const vote = { action: "vote", id: opened.id, expectedVersion: opened.version, position: "lead", outcome: "approve", reason: "Go" };
  await assert.rejects(act({ action: "open", ...gate }), { message: NO_PROJECTS_APP });
  await assert.rejects(act({ action: "read", id: opened.id }), { message: NO_PROJECTS_APP });
  await assert.rejects(act(vote), { message: NO_PROJECTS_APP });
  const told = await readFeedback({ action: "project_authority", args: { action: "read", id: opened.id } });
  assert.equal(told.isError, true);
  assert.match(told.content[0].text, /Projects app isn't here/);
  assert.equal(writes(), 0);

  // The chart is still read, with none of the project's reviews and nothing warned about.
  const seen = await act({ action: "chart" });
  assert.deepEqual([seen.version, seen.reviews], [1, []]);
  assert.deepEqual(await runnerReviews(), []);
  assert.equal(warn.mock.callCount(), 0);

  // A position's review needs no project.
  const asked = await review({ action: "request", position: "reviewer", topic: "Launch copy", revision: 1, require: [{ position: "lead" }] });
  assert.equal(asked.ok, true, JSON.stringify(asked));
  assert.equal((await act({ action: "vote", id: asked.id, position: "lead", revision: 1, outcome: "approve" })).status, "approved");

  // With the app back, the decision is where it was.
  decisionBindings.projects = projects;
  assert.equal((await act(vote)).status, "approved");
});
