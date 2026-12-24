// The policy and runner simulators joined (`sim/join.mjs`): one's work reaches the other, the times measured come back,
// and a policy change shows in the asks sent and in the quality of the projects.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_ASKS } from "../../../apps/mcp/src/projects/orgSim/engine.js";
import { START, WARM_DAYS, joined, limitsOf, measure, monthOf, sampled, summaryOf, workloadOf } from "../sim/join.mjs";
import { ASSUMED, BOTS, MEASURED, ORGANIZATION, POLICY_CHANGES, QUALITY } from "../sim/org.mjs";
import { qualityOf, reviewsOf } from "../sim/quality.mjs";
import { playWorkday } from "../sim/workday.mjs";
import { loadCode } from "../sim/world.mjs";

const HOUR = 3_600_000;
const { positions } = ORGANIZATION;
const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  throw new Error("no network in a simulated day");
};

/** A runner day that did everything asked of it, each ask in `minutes` and each project in `hours`. */
const quickDay = ({ mail, builds }, { minutes = 3, hours = 1 } = {}) => ({
  answers: mail.map(({ to }) => ({ to, waitMs: minutes * 60_000, answered: true })), builds: builds.map(({ scope }) => ({ scope, hours, finished: true })),
  pulls: 80, pullsMerged: 80, runs: 100, runsKilled: 0, tokenUsd: 100, boxUsd: 10, boxHours: 40, errors: [],
});
const measuredBy = (options) => measure(sampled(2).map((day) => quickDay(workloadOf(monthOf({ seed: 1 }), positions, day), options)));

test("a day's asks and builds from the policy simulator are played by the real runner, and replay exactly", async () => {
  const code = await loadCode(fileURLToPath(new URL("../../../", import.meta.url)));
  const month = monthOf({ seed: 2 });
  const workload = workloadOf(month, positions, WARM_DAYS);
  const from = START + WARM_DAYS * 24 * HOUR;
  const bots = new Set(positions.filter((each) => each.kind === "bot").map((each) => each.id));
  assert.equal(workload.mail.length, month.events.filter((event) => event.type === "mail" && bots.has(event.to) && event.at >= from && event.at < from + 24 * HOUR).length);
  assert.ok(workload.mail.length > 10 && workload.builds.length > 3, "the day was given nothing to do");
  // A slice of it, so the test is quick.
  const slice = { ...workload, others: workload.others.slice(0, 6), messages: workload.messages.slice(0, 6), builds: workload.builds.slice(0, 3), mail: workload.mail.slice(0, 12) };
  const day = await playWorkday(code, { ...slice, trouble: false });
  assert.deepEqual(day.errors, []);
  assert.equal(day.answers.length, 12);
  assert.ok(day.answers.every((each) => each.answered && each.waitMs > 0));
  assert.ok(day.builds.every((build) => build.finished && build.hours > 0));
  assert.equal(day.pulls, 6 + slice.builds.reduce((sum, build) => sum + ASSUMED.pulls[build.scope], 0));
  assert.equal(day.pullsMerged, day.pulls);
  assert.ok(day.tokenUsd > 0 && day.boxUsd > 0);
  assert.deepEqual(await playWorkday(code, { ...slice, trouble: false }), day);
  assert.deepEqual(calls, []);
});

test("the times the runner showed replace the policy simulator's guesses, and slower bots make projects take longer", () => {
  const measured = measuredBy({ minutes: 3, hours: 1 });
  assert.equal(measured.seats.birch.medianMs, 3 * 60_000);
  assert.ok(BOTS.every(({ mail }) => measured.seats[mail]), "a bot nobody asked has no times");
  const seat = (options) => monthOf({ seed: 1, measured: measuredBy(options) }).projects;
  const middle = (projects) => projects.filter((each) => each.shippedAt).map((each) => each.shippedAt - each.arriveAt).sort((a, b) => a - b).at(projects.length / 4);
  const usual = middle(seat({}));
  assert.ok(middle(seat({ minutes: 600 })) > usual + 5 * HOUR, "slower answers change nothing");
  assert.ok(middle(seat({ hours: 20 })) > usual + 5 * HOUR, "slower builds change nothing");
});

test("the two take turns until they agree", async () => {
  const given = [];
  const result = await joined({ days: 2, play: async (workloads) => {
    given.push(workloads);
    return workloads.map((workload) => quickDay(workload));
  } });
  assert.equal(result.settled, true);
  assert.equal(result.passes.length, given.length + 1);
  // The second pass's days are made with the times the first one's showed.
  assert.notDeepEqual(given[1][0].builds, given[0][0].builds);
  const { day, week, month } = result.spans;
  assert.ok(day.finished.mean < week.finished.mean && week.finished.mean < month.finished.mean);
  assert.equal(Math.round(month.usd), 30 * 110);
  // The share of projects that finish is the measured one: those not set aside, less the few still idle.
  assert.ok(Math.abs(result.finishedShare - (1 - MEASURED.setAsideShare)) < 0.05, `${result.finishedShare}`);
});

test("a day that broke is an error, never a number", async () => {
  await assert.rejects(joined({ days: 1, play: async ([workload]) => [{ ...quickDay(workload), errors: ["it broke"] }] }), /it broke/);
});

test("quality counts specialists whose comment changed the project over those who only commented, and a person most", () => {
  const review = (people, ...comments) => qualityOf({ people: new Set(people), specialists: new Map(comments.map((what, i) => [`seat-${i}`, what])) });
  assert.equal(review([]), 0);
  assert.ok(review([], "changed") > review([], "commented"));
  assert.ok(review([], "changed", "changed") > review([], "changed"));
  assert.ok(review(["founder"]) > review([], "changed", "changed", "commented"));
  assert.equal(review(["founder"], ...Array(9).fill("changed")), 100);
  assert.equal(review(["founder", "partner"]), QUALITY.person);
});

test("who commented comes from the run: a vote against always changed the project, a late vote never counts", () => {
  const result = { seed: 1, projects: [{ id: "p1" }, { id: "p12" }], events: [
    { type: "mail", to: "cto", text: "Vote on p1" }, { type: "vote", from: "product-lead", project: "p1", outcome: "decline" },
    { type: "mail", to: "founder", text: "Release p1?" }, { type: "mail", to: "executive-assistant", text: "Brief for p12 (assistant for founder)" },
  ] };
  const reviews = reviewsOf(result, positions);
  assert.deepEqual([...reviews.get("p1").people], ["founder"]);
  assert.deepEqual([...reviews.get("p1").specialists], [["product-lead", "changed"]]);
  assert.deepEqual([...reviews.get("p12").specialists.keys()], ["executive-assistant"]);
});

test("a policy change shows in the asks and the quality", () => {
  const measured = measuredBy();
  const under = (name) => summaryOf([1, 2, 3].map((seed) => monthOf({ seed, measured, change: name && POLICY_CHANGES[name].change })), positions, measured);
  const now = under(null);
  assert.ok(under("three-approvals").quality.specialists > now.quality.specialists);
  assert.ok(under("one-approval").quality.mean < now.quality.mean);
  const people = under("people-release");
  assert.ok(people.spans.month.personAsks.mean > 1.8 * now.spans.month.personAsks.mean);
  assert.ok(people.quality.mean > now.quality.mean + 20);
  assert.ok(under("people-sign-briefs").quality.personShare > now.quality.personShare);
});

test("more projects than one policy run takes are split into streams with no project lost or named twice", () => {
  const rates = { openedPerDay: 30 };
  const month = monthOf({ seed: 1, measured: measuredBy(), rates });
  assert.ok(month.projects.length > 2 * MAX_ASKS);
  assert.equal(new Set(month.projects.map((each) => each.id)).size, month.projects.length);
  const known = new Set(month.projects.map((each) => each.id));
  assert.ok(month.events.every((event) => event.project === undefined || known.has(event.project)));
  const reviews = reviewsOf(month, positions);
  assert.ok(month.projects.filter((each) => each.shippedAt).every((each) => reviews.get(each.id).specialists.size > 0));
});

test("what holds projects back is measured by taking each wait away", () => {
  const limits = limitsOf({ measured: measuredBy() });
  assert.ok(limits.idle.hours < limits.now.hours / 3, "idle time is most of a project's life");
  assert.ok(limits.setAside.finished > limits.now.finished);
  assert.ok(limits.started.finished > 1.15 * limits.now.finished);
  assert.ok(limits.bots.hours <= limits.now.hours);
});
