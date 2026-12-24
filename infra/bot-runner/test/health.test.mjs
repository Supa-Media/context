/**
 * A bot on Cloudflare never goes offline unnoticed (SUPA-208, health): its health from what the runner keeps, the
 * alarm re-armed when a queue would otherwise sit, and its person mailed once a day per problem. The pure rules are
 * checked here; `runnerHealth.test.mjs` drives the Durable Object itself with a fake container. Fake values throughout.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { BATCH_MS, POLL_MS } from "../src/ledger.js";
import { ALERT_RETRY_MS, ALERT_TRIES, FAIL_LIMIT, STALE_ALARM_MS, STUCK_GRACE_MS, STUCK_MIN_MS, alarmFix, alertDue, healthOf, retryMs } from "../src/health.js";

const now = Date.UTC(2026, 11, 12, 17);
const base = { state: "idle", queue: [], queuedAt: null, batchMs: BATCH_MS, failStreak: 0, lastError: null, lastSkip: null, now };

test("health: a quiet bot is ok", () => {
  assert.deepEqual(healthOf(base), { ok: true });
  assert.deepEqual(healthOf({ ...base, state: "waiting", queue: [{ type: "mail" }], queuedAt: now - BATCH_MS }), { ok: true });
});

test("health: an item waiting past twice the batch window plus five minutes, with no run started, is stuck", () => {
  const waited = 2 * BATCH_MS + STUCK_GRACE_MS;
  const queued = { ...base, state: "waiting", queue: [{ type: "routine" }] };
  assert.deepEqual(healthOf({ ...queued, queuedAt: now - waited }), { ok: true }, "at the line is not past it");
  const stuck = healthOf({ ...queued, queuedAt: now - waited - 1 });
  assert.equal(stuck.ok, false);
  assert.equal(stuck.why, "stuck");
  assert.match(stuck.words, /waited 35 minutes/);
  // The card's own window counts, but a short one is still given half an hour: a slow start is not a stopped bot.
  assert.deepEqual(healthOf({ ...queued, batchMs: 60_000, queuedAt: now - 7 * 60_000 - 1 }), { ok: true });
  assert.equal(healthOf({ ...queued, batchMs: 60_000, queuedAt: now - STUCK_MIN_MS - 1 }).why, "stuck");
  assert.equal(healthOf({ ...queued, batchMs: 30 * 60_000, queuedAt: now - STUCK_MIN_MS - 1 }).ok, true, "a long window is waited out");
  // Mail that came during a long run has waited only since the run ended.
  assert.deepEqual(healthOf({ ...queued, queuedAt: now - 10 * waited, freedAt: now - 15_000 }), { ok: true });
  assert.match(healthOf({ ...queued, queuedAt: now - 10 * waited, freedAt: now - waited - 1 }).words, /waited 35 minutes/);
  assert.equal(healthOf({ ...queued, queuedAt: now - waited - 1, freedAt: now - 10 * waited }).why, "stuck", "an older run end doesn't hide it");
  // A running or paused bot is not stuck: its poll or its pause holds the queue on purpose.
  assert.deepEqual(healthOf({ ...queued, state: "running", queuedAt: now - 10 * waited }), { ok: true });
  assert.deepEqual(healthOf({ ...queued, state: "paused", queuedAt: now - 10 * waited }), { ok: true });
});

test("health: three failed runs in a row is failing, and says the last error", () => {
  assert.deepEqual(healthOf({ ...base, failStreak: FAIL_LIMIT - 1, lastError: "The run stopped early (exit 1)." }), { ok: true });
  const failing = healthOf({ ...base, failStreak: FAIL_LIMIT, lastError: "The run stopped early (exit 1)." });
  assert.equal(failing.why, "failing");
  assert.equal(failing.words, "Its last 3 runs failed, the last with: the run stopped early (exit 1).");
  assert.equal(healthOf({ ...base, failStreak: 4 }).words, "Its last 4 runs failed.");
});

test("health: a skip for no key, no grant or not bound names the sign-in, ahead of failing or stuck", () => {
  const signIn = healthOf({ ...base, lastSkip: "no key", failStreak: 5 });
  assert.equal(signIn.why, "no sign-in");
  assert.match(signIn.words, /no model sign-in/);
  assert.equal(healthOf({ ...base, lastSkip: "no grant" }).why, "no access");
  assert.equal(healthOf({ ...base, lastSkip: "not bound" }).why, "no access");
  // A skip that is no fault (the runner off, a self-hosted card) is not a problem to raise.
  assert.deepEqual(healthOf({ ...base, lastSkip: "self-hosted" }), { ok: true });
  for (const each of [signIn, healthOf({ ...base, failStreak: 3 })]) assert.equal(each.words.split(". ").length, 1, "one sentence");
});

test("watchdog: a queue never sits without an alarm, and a live alarm is left alone", () => {
  const fix = (extra) => alarmFix({ state: "waiting", queueLength: 1, current: null, now, ...extra });
  assert.equal(fix({}), now, "waiting with no alarm starts now");
  assert.equal(fix({ state: "idle" }), now, "idle with items left behind starts now");
  assert.equal(fix({ state: "running" }), now, "a run with no poll is polled now");
  assert.equal(fix({ state: "finishing", queueLength: 0 }), now);
  assert.equal(fix({ state: "paused" }), now);
  assert.equal(fix({ state: "idle", queueLength: 0 }), null, "an idle bot with nothing waiting needs no alarm");
  assert.equal(fix({ current: now + POLL_MS }), null);
  assert.equal(fix({ current: now - 60_000 }), null, "an alarm just due is about to run");
  assert.equal(fix({ current: now - STALE_ALARM_MS - 1 }), now, "one long past never ran: armed again");
});

test("alerts: once a day per bot per problem, and only as health turns bad", () => {
  const day = "2026-12-12";
  const bad = { ok: false, why: "failing", words: "x" };
  assert.equal(alertDue({ health: bad, before: { ok: true }, alerts: null, day }), true);
  assert.equal(alertDue({ health: { ok: true }, before: { ok: true }, alerts: null, day }), false);
  assert.equal(alertDue({ health: bad, before: { ok: false, why: "failing" }, alerts: null, day }), false, "still the same problem");
  assert.equal(alertDue({ health: bad, before: { ok: true }, alerts: { day, sent: ["failing"] }, day }), false, "already mailed today");
  assert.equal(alertDue({ health: bad, before: { ok: true }, alerts: { day: "2026-12-11", sent: ["failing"] }, day }), true, "yesterday's mail was yesterday");
  assert.equal(alertDue({ health: bad, before: { ok: false, why: "stuck" }, alerts: { day, sent: ["stuck"] }, day }), true, "a new problem is mailed too");
  // A notice that was refused is owed: tried again after a while, a few times.
  const owed = (tries, at) => alertDue({ health: bad, before: { ok: false, why: "failing" }, alerts: { day, sent: [], owed: { why: "failing", tries, at } }, day, now });
  assert.equal(owed(1, now - ALERT_RETRY_MS), true);
  assert.equal(owed(1, now - ALERT_RETRY_MS + 1), false, "not on every look at the panel");
  assert.equal(owed(ALERT_TRIES, now - ALERT_RETRY_MS), false, "and not all day");
});

test("retries back off from 5 minutes to an hour", () => {
  assert.equal(retryMs(1), 5 * 60_000);
  assert.equal(retryMs(2), 10 * 60_000);
  assert.equal(retryMs(20), 60 * 60_000);
});

test("a wake and a routine are items the runner takes, like mail", async () => {
  const { askOf } = await import("../src/asks.js");
  const body = (item) => JSON.stringify({ workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger", item, urgent: false });
  assert.deepEqual(askOf("/deliver", body({ type: "wake" }))?.item, { type: "wake" });
  assert.deepEqual(askOf("/deliver", body({ type: "routine", area: "areas/finance", note: "areas/finance/routines/weekly.md", from: "context" }))?.item.type, "routine");
});
