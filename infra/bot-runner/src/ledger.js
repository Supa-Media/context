import { codexFailureWords } from "../../../packages/shared/src/botRunErrors.cjs";
/**
 * The bot runner's bookkeeping, kept apart from the Durable Object so it can be tested without Cloudflare: today's
 * spend, the queue of items waiting for a run, and when the next run starts.
 *
 * Nothing here is a credential. The Durable Object keeps who the bot is, its queue (kinds and note paths, never mail
 * text), today's spend and the state of its run; the gateway hands a run its keys when it starts and keeps none here.
 */

import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { OPENROUTER_PRICE } from "./openRouter.js";
import { workspaceOf } from "./workspace.js";

const { costOf, modelOf, spendDay, batchMinutesOf, DEFAULT_BATCH_MINUTES } = botRunner;

/**
 * Items wait this long so a burst of mail becomes one run, unless the bot's card sets `batch_minutes` (1 to 30). A
 * person's line or an interrupt skips the wait.
 */
export const BATCH_MS = DEFAULT_BATCH_MINUTES * 60 * 1000;

/** The card's batch window in milliseconds, or the default for a missing or malformed one. */
export function batchMsOf(minutes) {
  const valid = batchMinutesOf(minutes);
  return valid === null ? BATCH_MS : valid * 60 * 1000;
}
/** A run is stopped after 2 hours (Dev2, 2026-12-16: 45 minutes was too short); the poll checks on it this often. */
export const RUN_SECONDS = 120 * 60;
export const POLL_MS = 30 * 1000;
/** How long a Claude sign-in waits for the person's code. */
export const LOGIN_MS = 15 * 60 * 1000;
/** How long a sign-in waits for Claude to answer the code: inside the gateway's 90-second wait. */
export const LOGIN_FINISH_MS = 70 * 1000;

/**
 * How long the container keeps running after its Durable Object goes idle (`setInactivityTimeout`). Without one,
 * Cloudflare stops it shortly after the object's last request, which ended every sign-in before the person's code
 * came back (Dev, 2026-12-11). Set after each start, and again by a restarted object that finds its container running.
 */
/** Why a sign-in's code is refused, as booleans for the log (never the id or the code), or null when it may go on. */
export function loginRefusal({ login, loginId, now, running }) {
  const stored = login !== null && typeof login === "object";
  const sameId = stored && login.loginId === loginId;
  const expired = stored && now > login.expires;
  return stored && sameId && !expired && running ? null : { stored, sameId, expired, running };
}

export function keepAliveMs(kind) {
  return kind === "login" ? LOGIN_MS + 60 * 1000 : (RUN_SECONDS + 15 * 60) * 1000;
}
/** A paused bot looks again this often, so a new day (midnight ET) starts it. */
export const PAUSED_RECHECK_MS = 60 * 60 * 1000;

/**
 * A model subscription that hit its usage limit ("You've hit your weekly limit"): the run ends at once, so retrying
 * on the crash backoff only stacks failed runs (Bug Basher, Dec 15-16). Work waits and is tried every few hours, and
 * it never counts as a crash.
 */
export const LIMITED_RETRY_MS = 3 * 60 * 60 * 1000;
export const LIMITED_ERROR = "The model's subscription hit its usage limit. Work waits and is tried again every 3 hours.";
export const MAX_QUEUE = 50;

export function freshLedger(day) {
  return { day, spentUsd: 0, raisedUsd: 0, tokensIn: 0, tokensOut: 0, runs: 0, pausedMailed: false, urgentExtra: 0 };
}

/** Today's ledger: yesterday's is dropped at midnight ET. */
export function ledgerFor(ledger, at = Date.now()) {
  const day = spendDay(at);
  return ledger && ledger.day === day ? { ...freshLedger(day), ...ledger } : freshLedger(day);
}

const round = (n) => Math.round(n * 10000) / 10000;

/** A finished run's spend added to today's. */
export function charge(ledger, { costUsd, tokensIn, tokensOut }) {
  return {
    ...ledger,
    spentUsd: round(ledger.spentUsd + Math.max(0, Number(costUsd) || 0)),
    tokensIn: ledger.tokensIn + Math.max(0, Math.round(Number(tokensIn) || 0)),
    tokensOut: ledger.tokensOut + Math.max(0, Math.round(Number(tokensOut) || 0)),
    runs: ledger.runs + 1,
  };
}

/**
 * What a start asks the gate about the daily cap (SUPA-267): `urgentHuman` when a person's waking line is queued, with
 * today's count of runs already let past the cap. The gate holds the bound; this ledger holds the count.
 */
export function urgentAsk(queue, ledger) {
  return Array.isArray(queue) && queue.some((item) => item?.human === "1" && item.urgency === "urgent")
    ? { urgentHuman: true, urgentExtra: Number.isInteger(ledger?.urgentExtra) ? ledger.urgentExtra : 0 }
    : {};
}

/** Raise for today: the limit goes up, and a pause note may be sent again if the bot hits the new one. */
export function raise(ledger, usd) {
  return { ...ledger, raisedUsd: round(ledger.raisedUsd + Math.max(0, Number(usd) || 0)), pausedMailed: false, pauseTries: 0 };
}

// A runner's signal (`signals.js`) is one event: another of its kind for the same thread, at another time, is not a repeat.
const signalKey = (item) => JSON.stringify([item.type, item.note ?? "", item.thread ?? "", item.form ?? "", item.version ?? "", item.signal ?? "", item.type === "signal" ? item.at ?? "" : ""]);

/** A duplicate may still promote a waiting task to urgent. Unversioned changes in a live run must always signal. */
export function coversSignal(queue, item) {
  return queue.some((prior) => signalKey(prior) === signalKey(item)
    && (item.urgency !== "urgent" || prior.urgency === "urgent")
    && (item.unified !== "1" || prior.unified === "1"));
}

// Leave headroom under both the Durable Object value limit and the Linux per-variable limit for ITEMS.
// Context retains the actual assignments. These are bounded signals to re-read them.
function boundSignals(signals) {
  const list = [...signals];
  // A runner's own signal goes before any mail does: a burst of them never pushes a person's line out.
  const drop = () => list.splice(Math.max(0, list.findIndex((item) => item.type === "signal")), 1);
  while (list.length > MAX_QUEUE) drop();
  while (list.length && new TextEncoder().encode(JSON.stringify(list)).length > 96 * 1024) drop();
  return list;
}

/** The queue with `item` added once; the oldest items fall off past `MAX_QUEUE`. */
export function enqueue(queue, item) {
  const list = Array.isArray(queue) ? queue : [];
  if (coversSignal(list, item)) return list;
  const match = list.find((prior) => signalKey(prior) === signalKey(item));
  if (match) return boundSignals(list.map((prior) => prior === match ? { ...prior, ...item } : prior));
  return boundSignals([...list, item]);
}

/**
 * When the next run starts, given the alarm already set (or null). An urgent item starts it now; any other keeps a set
 * alarm or waits the bot's batch window (`batchMs`, `BATCH_MS` by default). A bot that is running or paused is not
 * started by mail: its own poll picks the queue up.
 */
export function nextAlarm({ now, urgent, human = false, current, state, batchMs = BATCH_MS }) {
  if (state === "running" || state === "finishing") return current;
  // A person's waking line asks the gate now: it may go past the daily cap, within its bound (SUPA-267 decision 1).
  if (state === "paused") return urgent && human ? now : current ?? now + PAUSED_RECHECK_MS;
  if (urgent) return now;
  return current ?? now + batchMs;
}

/**
 * Where a new ask goes: straight to the running orchestrator's inbox, which hands it to a helper now (decision 5,
 * option A), or the queue for the next run. A run that is finishing takes no more.
 */
export function deliveryRoute({ state, containerRunning }) {
  return state === "running" && containerRunning === true ? "inbox" : "queue";
}

/**
 * Dollars a run cost, from Claude Code's JSON result: list price for the model, with cache writes at 1.25 times the
 * input price and cache reads at a tenth of it. An estimate for a subscription, which bills a plan, not tokens. `price`
 * is a run's own (`priceIn`), for a model no list of ours has.
 */
export function usageCost(model, usage, price = null) {
  const u = usage && typeof usage === "object" ? usage : {};
  const n = (value) => Math.max(0, Number(value) || 0);
  const tokensIn = n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens);
  const tokensOut = n(u.output_tokens);
  const weightedIn = n(u.input_tokens) + 1.25 * n(u.cache_creation_input_tokens) + 0.1 * n(u.cache_read_input_tokens);
  if (price !== null) {
    const usd = (n(u.input_tokens) * price.inPerM + n(u.cache_creation_input_tokens) * price.cacheWritePerM + n(u.cache_read_input_tokens) * price.cachePerM + tokensOut * price.outPerM) / 1e6;
    return { tokensIn, tokensOut, costUsd: round(usd) };
  }
  return { tokensIn, tokensOut, costUsd: costOf(model, weightedIn, tokensOut) };
}

const PRICES = ["inPerM", "outPerM", "cachePerM", "cacheWritePerM"];
/**
 * A run's own prices per million tokens, or null for a run on our list's: those the gateway read from OpenRouter, or, for a
 * DeepSeek card whose key is OpenRouter's as it starts, those of the companies it is sent to (`openRouter.js`).
 */
export function priceIn(run) {
  const routed = Array.isArray(run?.secrets) && run.secrets.some((secret) => secret?.openRouter === true);
  const price = run?.price ?? (routed ? OPENROUTER_PRICE : null);
  if (price === null || typeof price !== "object" || !PRICES.every((name) => Number.isFinite(price[name]) && price[name] >= 0)) return null;
  return Object.fromEntries(PRICES.map((name) => [name, price[name]]));
}

/**
 * What a run cost. A coordinator run (SUPA-325) spans models: its own turns on the small one, each thread on its own. So
 * its tokens are priced per model (`usageByModel`); any with no model we know, and every other run, at the run's.
 */
export function runCost(run, { usage, usageByModel } = {}) {
  const price = priceIn(run);
  if (!run.coordinator || !usageByModel || typeof usageByModel !== "object") return usageCost(run.model, usage, price);
  const total = { tokensIn: 0, tokensOut: 0, costUsd: 0 };
  for (const [model, each] of Object.entries(usageByModel)) {
    const cost = usageCost(modelOf(model) ? model : run.model, each, price);
    for (const key of Object.keys(total)) total[key] += cost[key];
  }
  return { ...total, costUsd: round(total.costUsd) };
}

/** What the panel shows, its health and kept workspace included: never a key, never a line of mail. */
export function statusOf({ ledger, state, lastRunAt, lastError, health, workspace }, at = Date.now()) {
  const today = ledgerFor(ledger, at);
  const paused = state === "paused" && ledger?.day === today.day;
  return {
    state: paused ? "paused" : state === "running" || state === "finishing" ? "running" : state === "waiting" ? "waiting" : "idle",
    spentUsd: today.spentUsd,
    raisedUsd: today.raisedUsd,
    tokensIn: today.tokensIn,
    tokensOut: today.tokensOut,
    runsToday: today.runs,
    lastRunAt: Number.isFinite(lastRunAt) ? lastRunAt : null,
    lastError: typeof lastError === "string" ? lastError : null,
    // `{ok: true}` or `{ok: false, why, words}` (`health.js`).
    health: health !== null && typeof health === "object" && health.ok === false ? { ok: false, why: health.why, words: health.words } : { ok: true },
    workspace: workspaceOf(workspace),
  };
}

/** A short reason a run ended badly, from its exit code and result: categories only, never a log line. */
export function errorOf(exitCode, result) {
  if (exitCode === 124 || exitCode === 137) return "The run took over 2 hours and was stopped.";
  if (result && typeof result === "object") {
    // A clean model exit whose every helper failed is not a healthy run (SUPA-208).
    if (result.helpersAllFailed === true || (Array.isArray(result.helpers) && result.helpers[0] > 0 && result.helpers[0] === result.helpers[2]))
      return "Every helper failed. Unfinished work will be checked again.";
    if (result.poolFailed && !result.modelExit) return "The helper supervisor stopped. Unfinished work will be checked again.";
    if (exitCode !== 0 && result.inboxStage && !result.modelExit) return result.inboxStage === "start"
      ? "Context could not read the initial inbox." : "The final inbox check failed. Unconfirmed work is queued for recovery.";
    if (result.limited === true) return LIMITED_ERROR;
    if (result.codexFailure) return codexFailureWords(result.codexFailure);
    if (result.subtype === "error_no_tools") return "The run could not reach its tools. The next runs use the ordinary main session.";
    if (result.subtype === "error_max_turns") return "The run hit its turn limit.";
    if (result.is_error === true) return "The run ended with an error. Check the bot's model sign-in.";
  }
  if (exitCode === 75) return "Context could not refresh the inbox at the start or end of the run.";
  if (exitCode !== 0) return `The run stopped early (exit ${exitCode}).`;
  return null;
}
