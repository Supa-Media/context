/**
 * What this runner tells the workspace about its bot (SUPA-292), so Agent Mail can show which bots have a problem and
 * which model each is on: `POST /runner/state` at the gateway, kept there beside the bot's card and never as a note.
 *
 * It is sent when it differs from what was last sent, and otherwise only to renew it: what is said here has an end
 * (`until`), so a runner that goes quiet leaves no sign behind. A run is renewed every 5 minutes and a problem every 6
 * hours. Codes, counts, a model id and today's spend: never an error's text, a sign-in's name or a line of mail.
 */

import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { ledgerFor, LIMITED_ERROR, LIMITED_RETRY_MS } from "./ledger.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
export const RUN_AGAIN_MS = 5 * MINUTE;
export const RUN_KEPT_MS = 12 * MINUTE;
export const PROBLEM_AGAIN_MS = 6 * HOUR;
export const PROBLEM_KEPT_MS = 13 * HOUR;
/** A send nobody answered is tried again by an idle bot this much later. */
export const UNSENT_AGAIN_MS = 30 * MINUTE;

const KINDS = { "no sign-in": "sign-in", "no access": "access", failing: "failing", stuck: "stuck" };

/** The next midnight ET, when a day's spend starts again. */
export function dayEnd(now) {
  const today = botRunner.spendDay(now);
  // A day is 25 hours at most, the night the clocks go back.
  let [before, after] = [now, now + 25 * HOUR + MINUTE];
  while (after - before > 1000) {
    const middle = Math.floor((before + after) / 2);
    if (botRunner.spendDay(middle) === today) before = middle;
    else after = middle;
  }
  return Math.floor(after / MINUTE) * MINUTE;
}

/**
 * What is wrong between runs, or null. `last` is what was last said, whose start is kept while it is the same thing.
 * A used-up plan the next run gets past on another sign-in is no problem, so it is not one here (`handedOff`).
 */
export function problemOf({ state, queue, queuedAt, health, failStreak, lastError, lastRunAt, handedOff, retrying, alarm, last = null, now }) {
  const said = (kind, more = {}) => ({ kind, since: last?.kind === kind ? last.since : now, until: now + PROBLEM_KEPT_MS, ...more });
  if (lastError === LIMITED_ERROR && handedOff !== true && Number.isFinite(lastRunAt)) {
    const until = Math.max(lastRunAt, alarm ?? 0) + LIMITED_RETRY_MS;
    if (until > now) return { ...said("limit"), until: Math.min(until, now + PROBLEM_KEPT_MS), ...(alarm > now ? { next: alarm } : {}) };
  }
  if (health?.ok === false && KINDS[health.why] !== undefined) {
    return said(KINDS[health.why], health.why === "failing" ? { count: failStreak } : health.why === "stuck" ? { since: queuedAt } : {});
  }
  // New mail for a bot whose last run failed waits for its batch as any does: only what a failed run left has stopped.
  if (state === "waiting" && retrying === true && failStreak > 0 && queue.length > 0) return said("stopped", alarm > now ? { next: alarm } : {});
  return null;
}

/** The backup in use between runs, and when the first choice is tried again; null while the first choice is next. */
export function backupOf({ fallbackUntil, rests, lastRun, now }) {
  const others = Object.entries(rests ?? {}).filter(([step, until]) => until > now && step.split("/")[0] !== lastRun?.harness).map(([, until]) => until);
  if (lastRun?.backup === true && others.length > 0) return { model: lastRun.model, until: Math.min(...others) };
  if (!(fallbackUntil > now)) return null;
  return { model: lastRun?.backup === true ? lastRun.model : null, until: fallbackUntil };
}

async function healthPart(runner, sent, model, now) {
  const { storage } = runner;
  const [state, run, ledger] = [await runner.read("state", "idle"), await runner.read("run"), ledgerFor(await runner.read("ledger"), now)];
  const spend = { usd: ledger.spentUsd, raised: ledger.raisedUsd, until: dayEnd(now) };
  // What a coordinator's turns run on, once its box said so: it stands for the rest of that run.
  const seen = run?.coordinator ? (model ?? (sent?.seen?.run === run.startedAt ? sent.seen.model : null)) : null;
  const running = (state === "running" || state === "finishing") && run ? { model: seen ?? run.model ?? null, backup: run.fallback === true, until: now + RUN_KEPT_MS } : null;
  // The backup after a run is named by the run's own model, not by the one that answered.
  const lastRun = running ? { model: run.model ?? null, backup: running.backup, harness: run.harness } : (sent?.lastRun ?? null);
  const problem = running ? null : problemOf({
    state,
    queue: await runner.read("queue", []),
    queuedAt: await runner.read("queuedAt"),
    health: await runner.healthNow(now),
    failStreak: await runner.read("failStreak", 0),
    lastError: await runner.read("lastError"),
    lastRunAt: await runner.read("lastRunAt"),
    handedOff: await runner.read("handedOff", false),
    retrying: await runner.read("retrying", false),
    alarm: await storage.getAlarm(),
    last: sent?.problem ?? null,
    now,
  });
  const backup = running ? null : backupOf({ fallbackUntil: await runner.read("fallbackUntil", 0), rests: await runner.read("rests"), lastRun, now });
  return { health: { running, problem, backup, spend }, lastRun, seen: seen === null ? null : { run: run.startedAt, model: seen } };
}

/** What makes two of them the same: everything but the ends that only move with the clock. */
const sameAs = ({ running, problem, backup, spend }) =>
  JSON.stringify([running && [running.model, running.backup], problem && { ...problem, until: 0 }, backup, spend.usd === 0 && spend.raised === 0 ? null : spend]);

/**
 * Sends what changed, or what is due again. `work` is what the bot is on, by thread, or undefined where the caller does
 * not know: what was said of it before then stands until its own end. `model` is the one a coordinator's box named.
 */
export async function sendState(runner, { work, model, now = Date.now() } = {}) {
  const who = await runner.read("who");
  if (who === null) return null;
  const sent = await runner.read("stateSent");
  const { health, lastRun, seen } = await healthPart(runner, sent, model, now);
  const key = sameAs(health);
  const every = health.running ? RUN_AGAIN_MS : health.problem ? PROBLEM_AGAIN_MS : Infinity;
  const healthDue = key !== sent?.key || now - sent.at >= every;
  const doing = work === undefined ? undefined : JSON.stringify(work.map(({ since, until, ...each }) => (each.how === "stopped" ? { ...each, since } : each)));
  const workDue = doing !== undefined && (doing !== (sent?.doing ?? "[]") || (work.length > 0 && now - (sent?.workAt ?? 0) >= RUN_AGAIN_MS));
  let taken = true;
  if (healthDue || workDue) {
    const answer = await runner.gateway("/runner/state", { workspaceId: who.workspaceId, bot: who.bot, owner: who.owner, ...(healthDue ? { health } : {}), ...(workDue ? { work } : {}) });
    taken = answer?.ok === true;
    if (taken) {
      await runner.storage.put("stateSent", {
        ...(sent ?? {}),
        lastRun,
        seen,
        ...(healthDue ? { key, at: now, problem: health.problem && { kind: health.problem.kind, since: health.problem.since } } : {}),
        ...(workDue ? { doing, workAt: now } : {}),
      });
    }
  }
  // A resting bot has no other reason to wake, and its sign would end while the problem stands.
  if ((!taken || health.problem) && (await runner.read("state", "idle")) === "idle" && (await runner.storage.getAlarm()) === null) {
    await runner.storage.setAlarm(now + (taken ? PROBLEM_AGAIN_MS : UNSENT_AGAIN_MS));
    // Work that came in meanwhile set its own alarm, which this one may just have written over: it is not kept waiting.
    if ((await runner.read("state", "idle")) !== "idle") await runner.storage.setAlarm(now);
  }
  return taken;
}
