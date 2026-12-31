// The policy and runner simulators joined (`sim/join.mjs`): one's work reaches the other, the times measured come back,
// and a policy change shows in the asks sent and in the quality of the projects.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_ASKS } from "../../../apps/mcp/src/organization/orgSim/engine.js";
import { START, WARM_DAYS, joined, limitsOf, measure, monthOf, sampled, summaryOf, workloadOf } from "../sim/join.mjs";
import { ASSUMED, BOTS, CLOSENESS, MEASURED, ORGANIZATION, POLICY_CHANGES, PRACTICE, QUALITY, TIMED } from "../sim/org.mjs";
import { asPractised } from "../sim/closing.mjs";
import { Closeness } from "../sim/contact.mjs";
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
const code = await loadCode(fileURLToPath(new URL("../../../", import.meta.url)));
const measuredBy = (options) => measure(sampled(2).map((day) => quickDay(workloadOf(monthOf({ seed: 1 }), positions, day), options)));

test("a day's asks and builds from the policy simulator are played by the real runner, and replay exactly", async () => {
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

test("the joined run's days cost less with coordinators on, so the card reaches its runner too", async () => {
  const workload = workloadOf(monthOf({ seed: 1 }), positions, WARM_DAYS + 1);
  const slice = { ...workload, others: [], messages: workload.messages.slice(0, 6), builds: workload.builds.slice(0, 3), mail: workload.mail.slice(0, 12), trouble: false };
  const [off, on] = [await playWorkday(code, slice), await playWorkday(code, { ...slice, cardFields: { coordinator: "on" } })];
  assert.deepEqual(on.errors, []);
  assert.ok(on.tokenUsd < 0.75 * off.tokenUsd, `$${on.tokenUsd} with them on, $${off.tokenUsd} with them off`);
});

test("the times the runner showed replace the policy simulator's guesses, and slower bots make projects take longer", () => {
  const measured = measuredBy({ minutes: 3, hours: 1 });
  assert.equal(measured.seats.birch.medianMs, 3 * 60_000);
  assert.ok(BOTS.every(({ mail }) => measured.seats[mail]), "a bot nobody asked has no times");
  const seat = (options) => monthOf({ seed: 1, measured: measuredBy(options) }).projects;
  // The three quarters mark: a brief that comes late holds nothing up, so only the others wait for an answer.
  const threeQuarters = (projects) => projects.filter((each) => each.shippedAt).map((each) => each.shippedAt - each.arriveAt).sort((a, b) => a - b).at(-projects.length / 5);
  const usual = threeQuarters(seat({}));
  assert.ok(threeQuarters(seat({ minutes: 600 })) > usual + 5 * HOUR, "slower answers change nothing");
  assert.ok(threeQuarters(seat({ hours: 20 })) > usual + 5 * HOUR, "slower builds change nothing");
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
  assert.ok(result.passes.at(-1).finished === month.finished.mean, "a project that closes after the month was counted");
  // The share of projects that finish is the measured one: those not set aside, less the few still open.
  assert.ok(Math.abs(result.finishedShare - (1 - MEASURED.setAsideShare)) < 0.05, `${result.finishedShare}`);
});

test("a day that broke is an error, never a number", async () => {
  await assert.rejects(joined({ days: 1, play: async ([workload]) => [{ ...quickDay(workload), errors: ["it broke"] }] }), /it broke/);
});

test("quality counts a person most, then specialists whose comment changed the project by how close they are to one", () => {
  const review = (people, ...comments) => qualityOf({ people: new Set(people), specialists: new Map(comments.map(([changed, factor], i) => [`seat-${i}`, { changed, factor }])) });
  const [near, far, only] = [[true, 1], [true, CLOSENESS.floor], [false, 1]];
  assert.equal(review([]), 0);
  assert.equal(review([], near), QUALITY.changed);
  assert.equal(review([], far), QUALITY.changed * CLOSENESS.floor);
  assert.equal(review([], only), QUALITY.commented);
  assert.ok(review(["founder"]) > review([], near, far, only));
  // Three count, the closest first; one more is only another comment.
  assert.equal(review([], far, near, near, near), 3 * QUALITY.changed + QUALITY.commented);
  assert.equal(review(["founder", "partner"], near, near, near, near, only), 100);
});

test("a seat comes close with each message from a person and drifts without them", () => {
  const day = 24 * HOUR;
  const seat = new Closeness([{ at: 0, seat: "cto" }, { at: 60_000, seat: "cto" }, { at: 0, seat: "growth-lead" }]);
  const near = (name, at) => seat.at(name, at).factor;
  assert.ok(near("cto", 120_000) > near("growth-lead", 120_000), "two messages are no better than one");
  assert.ok(Math.abs(near("growth-lead", CLOSENESS.halfLifeDays * day) - CLOSENESS.gain / 2) < 1e-9);
  assert.equal(near("cto", 14 * day), CLOSENESS.floor);
  assert.deepEqual(seat.at("quality-lead", day), { factor: CLOSENESS.floor, heardAt: null });
  // A message still to come counts for nothing.
  assert.equal(new Closeness([{ at: day, seat: "cto" }]).at("cto", 0).heardAt, null);
  seat.add({ at: 14 * day, seat: "cto" });
  assert.ok(near("cto", 14 * day) >= CLOSENESS.gain);
});

test("who commented comes from the run, as close as they were then: a vote against always changed the project", () => {
  const day = 24 * HOUR;
  const month = { seed: 1, projects: [{ id: "p1" }, { id: "p12" }], contacts: [{ at: 0, seat: "product-lead" }, { at: 20 * day, seat: "product-lead" }], events: [
    { at: 1, type: "mail", to: "cto", text: "Vote on p1" }, { at: 1, type: "vote", from: "product-lead", project: "p1", outcome: "decline" },
    { at: 1, type: "mail", to: "founder", text: "Check-in from cto for p12" }, { at: 1, type: "mail", to: "founder", text: "Release p1?" },
    { at: 15 * day, type: "vote", from: "product-lead", project: "p12", outcome: "decline" }, { at: 15 * day, type: "mail", to: "executive-assistant", text: "Brief for p12 (assistant for founder)" },
  ] };
  const reviews = reviewsOf(month, positions);
  assert.deepEqual([...reviews.get("p1").people], ["founder"]);
  assert.deepEqual([...reviews.get("p1").specialists.keys()], ["product-lead"]);
  const [then, later] = ["p1", "p12"].map((id) => reviews.get(id).specialists.get("product-lead"));
  assert.ok(then.changed && later.changed);
  assert.ok(then.factor > 0.45 && later.factor === CLOSENESS.floor);
  assert.deepEqual([...reviews.get("p12").specialists.keys()].sort(), ["executive-assistant", "product-lead"]);
  assert.equal(reviews.get("p12").people.size, 0, "a check-in is not a review");
});

test("a late brief is approved after the last merge, and its votes change nothing", () => {
  const at = (hours) => hours * HOUR;
  const run = { seed: 1, start: 0, hours: 100, projects: [{ id: "p1", scope: "S", pulls: 1, arriveAt: 0, shippedAt: at(8) }, { id: "p2", scope: "S", pulls: 1, arriveAt: 0, shippedAt: null, stuck: { why: "dropped" } }], events: [
    { at: 0, type: "mail", to: "cto", text: "Brief for p1" }, { at: at(1), type: "vote", from: "cto", project: "p1", outcome: "approve" },
    { at: at(2), type: "build", project: "p1" }, { at: at(5), type: "mail", to: "founder", text: "Deploy p1" }, { at: at(8), type: "ship", project: "p1" },
  ] };
  const none = { medianHours: 1e-6, p90Hours: 1e-5 };
  const steady = { asksLate: none, betweenPulls: none, closing: { medianHours: 10, p90Hours: 10.6 }, closeWithinHours: null };
  const laid = (practice) => {
    const { projects, events } = asPractised(run, { ...steady, ...practice });
    return { ...projects[0], times: Object.fromEntries(events.map((event) => [event.text ?? event.type, Math.round(event.at / HOUR)])), late: events.filter((event) => event.late).length };
  };
  const [written, late, ruled] = [{ briefsLate: 0 }, { briefsLate: 1 }, { briefsLate: 1, closeWithinHours: 2 }].map(laid);
  assert.deepEqual([written.times["Brief for p1"], written.times.vote, written.times.build, written.times["Deploy p1"], written.late], [0, 1, 2, 5, 0]);
  // Built from the start, merged after 3 hours, asked then, approved 2 hours on.
  assert.deepEqual([late.times.build, late.mergedAt / HOUR, late.times["Brief for p1"], late.times.vote, late.times["Deploy p1"], late.late], [0, 3, 3, 4, 5, 2]);
  assert.ok(late.shippedAt > at(5 + 1.15 + 7) && late.times.ship === Math.round(late.shippedAt / HOUR));
  // The deploy waits for nobody, and the rule closes the project 2 hours after its merge, approved or not.
  assert.equal(ruled.shippedAt, at(5));
  // Asked an hour and a half after the merge, the vote would come after the project closed, so it never does.
  const skipped = laid({ briefsLate: 1, closeWithinHours: 2, asksLate: { medianHours: 1.5, p90Hours: 1.6 } });
  assert.deepEqual([skipped.times["Brief for p1"] !== undefined, skipped.times.vote, skipped.late], [true, undefined, 1]);
  // One that closes after the month is still open when it ends.
  run.hours = 10;
  assert.equal(laid({ briefsLate: 1 }).shippedAt, null);
  // A person's release holds even under the rule.
  run.projects[0].customerFacing = true;
  assert.equal(laid({ briefsLate: 1, closeWithinHours: 2 }).shippedAt, at(6));
});

test("before the 2-hour rule projects wait where the timed ones did, and the rule lands near its real estimate", () => {
  const measured = measuredBy();
  const under = (name) => summaryOf([1, 2, 3, 4, 5, 6].map((seed) => monthOf({ seed, measured, change: name && POLICY_CHANGES[name].change })), positions, measured);
  const [ruled, before, written] = [null, "close-by-owner", "briefs-first"].map(under);
  const near = (found, target, share, what) => assert.ok(Math.abs(found - target) <= share * target, `${what}: ${found} beside ${target}`);
  near(before.timed.building, TIMED.building, 0.15, "until the last merge");
  near(before.timed.approving, TIMED.approving, 0.2, "a late yes");
  near(before.timed.after.average, TIMED.after.average, 0.15, "after the last merge");
  near(before.timed.after.median, TIMED.after.median, 0.15, "after the last merge, middle case");
  near(before.timed.after.overDay, TIMED.after.overDay, 0.2, "over a day after it");
  // Not fitted: the real projects, each closed 2 hours after its last merge, average 11.1 hours.
  near(ruled.timed.average, 11.1, 0.2, "with the rule");
  assert.equal(written.timed.approving, 0);
  assert.ok(PRACTICE.briefsLate > 0.5 && written.quality.mean > ruled.quality.mean + 2, "a yes after the merge is worth as much as one before it");
});

test("a check-in before a project makes specialists close, at the price of a person's time and a wait", () => {
  const measured = measuredBy();
  const under = (name) => summaryOf([1, 2, 3].map((seed) => monthOf({ seed, measured, change: name && POLICY_CHANGES[name].change })), positions, measured);
  const [now, first, regular] = [null, "check-in-first", "regular-check-ins"].map(under);
  for (const seat of ["devops-lead", "quality-lead"]) {
    assert.ok(now.seats[seat].daysSince === null && Math.abs(now.seats[seat].factor - CLOSENESS.floor) < 1e-9);
    assert.ok(first.seats[seat].factor > CLOSENESS.drifted && regular.seats[seat].factor > CLOSENESS.drifted, seat);
  }
  for (const changed of [first, regular]) {
    assert.ok(changed.quality.mean > 1.04 * now.quality.mean, `${changed.quality.mean} beside ${now.quality.mean}`);
    assert.ok(changed.spans.month.personAsks.mean > now.spans.month.personAsks.mean + 10);
  }
  assert.ok(first.medianHours > now.medianHours + 0.5, "the project does not wait for the person");
  assert.equal(first.spans.month.started.mean, now.spans.month.started.mean, "a held project started when it was asked for");
});

test("the messages people write to a seat reach its bot in the runner's day", () => {
  const month = monthOf({ seed: 1 });
  const day = workloadOf(month, positions, WARM_DAYS + 1);
  assert.ok(day.messages.filter((each) => each.to === "quill").length >= 20);
  assert.ok(day.messages.every((each) => ["@nora", "@lin"].includes(each.from) && each.at >= 0 && each.at < 24 * HOUR));
  const checked = monthOf({ seed: 1, change: POLICY_CHANGES["regular-check-ins"].change });
  assert.ok(checked.contacts.length > month.contacts.length + 50);
});

test("a policy change shows in the asks and the quality", () => {
  const measured = measuredBy();
  const under = (name) => summaryOf([1, 2, 3].map((seed) => monthOf({ seed, measured, change: name && POLICY_CHANGES[name].change })), positions, measured);
  const now = under(null);
  assert.ok(under("three-approvals").quality.specialists > now.quality.specialists);
  assert.ok(under("one-approval").quality.mean < now.quality.mean);
  const people = under("people-release");
  assert.ok(people.spans.month.personAsks.mean > 1.8 * now.spans.month.personAsks.mean);
  assert.ok(people.quality.mean > now.quality.mean + 0.8 * 0.9 * QUALITY.person);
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
  assert.ok(month.projects.filter((each) => each.shippedAt).every((each) => reviews.has(each.id)));
});

test("what holds projects back is measured by taking each wait away", () => {
  const limits = limitsOf({ measured: measuredBy() });
  const before = limitsOf({ measured: measuredBy(), change: POLICY_CHANGES["close-by-owner"].change });
  assert.ok(before.closing.hours < 0.6 * before.now.hours, "most of a project's life came after its last merge");
  assert.ok(limits.closing.hours < limits.now.hours && limits.closing.hours > 0.8 * limits.now.hours, "the rule leaves little to gain there");
  assert.ok(limits.pulls.hours < limits.now.hours);
  assert.ok(limits.setAside.finished > limits.now.finished);
  assert.ok(limits.started.finished > 1.15 * limits.now.finished);
  assert.ok(limits.bots.hours <= limits.now.hours);
});
