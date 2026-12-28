/**
 * A bot on Cloudflare never goes offline unnoticed (`projects/bot-runner`, SUPA-208; Workhorse and Bug Basher stopped
 * checking in and nothing said so until a person mailed them). Pure, so it is tested without Cloudflare:
 *
 * - `healthOf`: the bot's health from what its Durable Object keeps. A skip that says no model sign-in, no grant or
 *   not bound names that; `FAIL_LIMIT` failed runs in a row is failing; an item that has waited past twice the batch
 *   window plus `STUCK_GRACE_MS`, and at least `STUCK_MIN_MS`, with no run started is stuck. Only time the bot was free
 *   counts: mail that came during a long run, or behind a pause, starts its wait when the bot is free again.
 * - `alarmFix`: the watchdog. A queue is never left without an alarm, and an alarm long past is armed again.
 * - `alertDue`: the person is mailed as health turns bad, at most once a day per bot per problem. A notice
 *   that was refused is owed and tried again, `ALERT_TRIES` times a day.
 *
 * The words are for a person, one plain sentence; nothing here is a key, a token or a line of mail.
 */

import { BATCH_MS } from "./ledger.js";

export const FAIL_LIMIT = 3;
export const STUCK_GRACE_MS = 5 * 60 * 1000;
/** A bot with a short batch window is still given this long: a slow start is not a stopped bot. */
export const STUCK_MIN_MS = 30 * 60 * 1000;
/** A refused notice is tried this many times a day, this far apart. */
export const ALERT_TRIES = 3;
export const ALERT_RETRY_MS = 10 * 60 * 1000;
/** An alarm this far past its time never ran (Cloudflare gives up on a failing alarm after its retries). */
export const STALE_ALARM_MS = 10 * 60 * 1000;
const RETRY_FIRST_MS = 5 * 60 * 1000;
const RETRY_MAX_MS = 60 * 60 * 1000;

/** A gateway skip that is a sign-in problem the person fixes, and the `why` it reads as. */
export const SIGN_IN_SKIPS = { "no key": "no sign-in", "no grant": "no access", "not bound": "no access" };
/** Skips that are no fault of the bot: they neither count as a failure nor clear one. */
export const NEUTRAL_SKIPS = new Set(["off", "flag off", "self-hosted", "paused", "on tex"]);

const WORDS = {
  "no sign-in": "It can't run: it has no model sign-in for its billing, so connect one under Billing in its panel.",
  "no access": "It can't run: Context couldn't sign it in, so check that its person can still edit this workspace.",
};

const plain = (sentence) => {
  const text = String(sentence).trim().replace(/\.$/, "");
  return text.charAt(0).toLowerCase() + text.slice(1);
};

/** `{ok: true}`, or `{ok: false, why, words}`. */
export function healthOf({ state, queue, queuedAt, freedAt = null, batchMs = BATCH_MS, failStreak = 0, lastError = null, lastSkip = null, now = Date.now() }) {
  const signIn = SIGN_IN_SKIPS[lastSkip];
  if (signIn !== undefined) return { ok: false, why: signIn, words: WORDS[signIn] };
  const streak = Number.isInteger(failStreak) ? failStreak : 0;
  if (streak >= FAIL_LIMIT) {
    const last = typeof lastError === "string" && lastError.trim() !== "" ? `, the last with: ${plain(lastError)}` : "";
    return { ok: false, why: "failing", words: `Its last ${streak} runs failed${last}.` };
  }
  const waiting = Array.isArray(queue) && queue.length > 0 && (state === "idle" || state === "waiting");
  const window = Number.isFinite(batchMs) && batchMs > 0 ? batchMs : BATCH_MS;
  const since = Number.isFinite(freedAt) ? Math.max(queuedAt, freedAt) : queuedAt;
  if (waiting && Number.isFinite(queuedAt) && now - since > Math.max(2 * window + STUCK_GRACE_MS, STUCK_MIN_MS)) {
    const minutes = Math.floor((now - since) / 60000);
    return { ok: false, why: "stuck", words: `Its mail has waited ${minutes} minutes and no run has started.` };
  }
  return { ok: true };
}

/**
 * When the alarm must be set so nothing sits, or null when the one set (or none) is right. Anything but an idle bot
 * with an empty queue needs an alarm: a waiting queue starts, a run is polled, a pause rechecks.
 */
export function alarmFix({ state, queueLength, current, now = Date.now() }) {
  if (Number.isFinite(current) && current >= now - STALE_ALARM_MS) return null;
  if (state === "idle" && !(queueLength > 0)) return null;
  return now;
}

/**
 * Whether the person is mailed about `health` now: it just turned bad, and this problem was not mailed today. A notice
 * still owed today (`alerts.owed`) is due again after `ALERT_RETRY_MS`, until its tries are spent.
 */
export function alertDue({ health, before, alerts, day, now = Date.now() }) {
  if (!health || health.ok !== false) return false;
  const owed = alerts && alerts.day === day ? alerts.owed : null;
  if (owed && owed.why === health.why) return owed.tries < ALERT_TRIES && now - owed.at >= ALERT_RETRY_MS;
  if (before && before.ok === false && before.why === health.why) return false;
  const sent = alerts && alerts.day === day && Array.isArray(alerts.sent) ? alerts.sent : [];
  return !sent.includes(health.why);
}

/** How long a run that could not start waits before it tries again: 5 minutes, doubling, at most an hour. */
export function retryMs(failStreak) {
  const n = Math.max(1, Number.isInteger(failStreak) ? failStreak : 1);
  return Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.min(n - 1, 10));
}

export const SKIPS = {
  off: "The bot runner is off here.",
  "no grant": "Context couldn't open a session for the bot. Check that its person can still edit this workspace.",
  "flag off": "The bot runner is off for the bot's person.",
  "not their bot": "The bot's card names somebody else.",
  "self-hosted": "The bot runs on its own computer, not here.",
  "on tex": "The bot runs on Tex's system, not here.",
  "no key": "The bot has no model sign-in for its billing. Open its panel and connect one.",
  "not bound": "Context couldn't sign the run in as the bot.",
  "no environment": "The bot's environment note isn't there. Check the environment line on its card.",
  "bad environment": "The bot's environment note has a mistake. Open it and fix it.",
  "no model": "OpenRouter isn't offering the bot's model right now. Pick another model on its card.",
  "old runner": "The runner is being updated. It will try again on the next mail.",
};
