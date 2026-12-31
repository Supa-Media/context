/**
 * Calibration and demand for the organization simulator (`engine.js`).
 *
 * Seats are calibrated from the bots' scorecards (`workspaceStore/botScorecard.js`), which count every ask a bot was
 * sent in mail and when its answer or close came, from the bots' event log and check-ins. A seat's model is its median
 * and p90 time to answer and how many it answers a day, over the last 7 days, or 30 when 7 holds fewer than
 * `MIN_ANSWERS`. People have no scorecard and keep the engine's defaults unless a caller supplies them.
 */
import { HOUR, PRIORITIES, rng, SCOPE_HOURS } from "./engine.js";

/**
 * The parameters fitted on Supa's own organization (Dev2, 2026-12-16: "make sure those parameters are realistic or
 * they're properly estimated"). Measured on the week of Dec 2-8 2026 from the project ledger (each project's
 * `created:` and `finished:`), agent mail and merged pull requests, and scored on Dec 9-15: 24.6 ships predicted (18
 * to 29 across seeds) against 20 dated (23 with the three finished without a date), and a median of 99 hours from ask
 * to ship against 93, where the office mockup's first guesses (34 asks a day, nominal build hours, nothing parked)
 * predicted 39 ships and 23 hours. Re-measure them with `backtest.js` `fit` when the organization changes.
 */
export const CALIBRATED_DEFAULTS = Object.freeze({
  perDay: 5, // new projects a day: 4.6 on Dec 9-15, 9.6 the week before
  dropRate: 0.4, // asks that never ship
  parkRate: 0.4, // asks parked, then picked up again
  parkHours: 93, // median wait before a parked ask is picked up: the ledger's median ask-to-finish span
  builderSlots: 4,
  build: Object.freeze({ medianHours: 6, p90Hours: 18 }), // a medium project's build; small x0.5, large x2
  killRate: 0.15,
  zoneOffsetHours: -5,
  awake: Object.freeze([8, 23]),
});

/** Answers a window needs before its times are trusted over the defaults. */
export const MIN_ANSWERS = 3;

/** actor → `{medianMs, p90Ms, perDay, answers, days, source}` from scorecards `[{bot, windows}]`. */
export function calibrateFromScorecards(cards, { days = 7 } = {}) {
  const out = {};
  for (const card of Array.isArray(cards) ? cards : []) {
    const windows = Array.isArray(card?.windows) ? card.windows : [];
    const pick = [days, 30].map((d) => windows.find((w) => w.days === d)).find((w) => w && w.answers >= MIN_ANSWERS && w.medianMs > 0);
    if (!pick || typeof card.bot !== "string") continue;
    out[card.bot] = {
      medianMs: pick.medianMs,
      p90Ms: Math.max(pick.p90Ms ?? pick.medianMs, pick.medianMs),
      // A seat that answered nothing is not idle: the queue model needs a floor.
      perDay: Math.max(1, pick.answersPerDay ?? pick.answers / pick.days),
      answers: pick.answers,
      days: pick.days,
      source: "scorecard",
    };
  }
  return out;
}

/**
 * Asks paired with what resolved them, straight from mail events `[{at, from, to, replyTo}]` (`mail.cjs` `parseMail`):
 * a line to one name is an ask; that name's first later line answering it (`replyTo` its time) resolves it. Used where
 * no scorecard reaches, and by the backtest to measure what actually happened.
 */
export function waitsFromMail(events) {
  const asks = [];
  const byAt = new Map();
  for (const e of events) {
    if (!e || typeof e.at !== "string" || typeof e.from !== "string") continue;
    if (typeof e.replyTo === "string") {
      const ask = byAt.get(e.replyTo);
      if (ask && ask.to === e.from && ask.answeredAt === null && e.at >= ask.at) ask.answeredAt = e.at;
    }
    if (typeof e.to === "string" && e.to !== "everyone" && e.to !== e.from) {
      const ask = { at: e.at, from: e.from, to: e.to, answeredAt: null };
      asks.push(ask);
      byAt.set(e.at, ask);
    }
  }
  return asks.map((a) => ({ ...a, waitMs: a.answeredAt === null ? null : Date.parse(a.answeredAt) - Date.parse(a.at) }));
}

/** actor → model from paired asks (`waitsFromMail`) over `days`. */
export function calibrateFromWaits(asks, { days }) {
  const by = new Map();
  for (const a of asks) if (a.waitMs !== null) by.set(a.to, [...(by.get(a.to) ?? []), a.waitMs]);
  const out = {};
  for (const [actor, ws] of by) {
    if (ws.length < MIN_ANSWERS) continue;
    const s = [...ws].sort((x, y) => x - y);
    const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
    // Throughput is every ask the seat was sent: a bot wakes once for its whole queue, so unanswered lines were still read.
    const sent = asks.filter((a) => a.to === actor).length;
    out[actor] = { medianMs: Math.max(1000, q(0.5)), p90Ms: Math.max(1000, q(0.9)), perDay: Math.max(1, sent / days), answers: s.length, days, source: "mail" };
  }
  return out;
}

/**
 * A seeded span of asks: `perDay` projects spread over waking hours, each with an area from `areas` (area → weight),
 * a scope and a priority. Defaults follow the office mockup's mix.
 */
export function demand({ seed = 7, start = 0, hours = 24, perDay = 34, areas, scopes = { S: 0.5, M: 0.35, L: 0.15 }, priorities = { 0: 0.15, 1: 0.45, 2: 0.4 }, customerFacing = 0.3, zoneOffsetHours = -5 }) {
  if (!areas || !Object.keys(areas).length) throw new TypeError("demand needs areas");
  const r = rng(seed ^ 0x9e3779b9);
  const pick = (weights) => {
    const pairs = Object.entries(weights);
    const total = pairs.reduce((sum, [, w]) => sum + w, 0);
    let u = r() * total;
    for (const [k, w] of pairs) if ((u -= w) < 0) return k;
    return pairs[pairs.length - 1][0];
  };
  const n = Math.round((perDay * hours) / 24);
  const asks = [];
  for (let i = 0; i < n; i += 1) {
    // Most asks arrive while people are up (8 AM to 11 PM in their zone); some come overnight.
    let at = start + r() * hours * HOUR;
    const h = ((((at / HOUR + zoneOffsetHours) % 24) + 24) % 24);
    if ((h < 8 || h >= 23) && r() < 0.6) at = at - h * HOUR + (8 + r() * 14) * HOUR;
    at = Math.min(start + hours * HOUR - 1, Math.max(start, at));
    const scope = pick(scopes);
    const priority = Number(pick(priorities));
    asks.push({ at, area: pick(areas), scope: scope in SCOPE_HOURS ? scope : "M", priority: PRIORITIES.includes(priority) ? priority : 1, customerFacing: r() < customerFacing });
  }
  return asks.sort((a, b) => a.at - b.at).map((a, i) => ({ id: `p${i + 1}`, ...a }));
}

/**
 * A build span `{medianHours, p90Hours}` from finished projects `[{createdAt, finishedAt}]` (ms), as the project
 * ledger records them (`created:` and `finished:` in each project's about.md). It is the whole ask-to-ship span, so
 * it is a starting point for `backtest.js` `fit`, not the build time itself.
 */
export function buildFromLedger(projects) {
  const spans = projects.filter((p) => Number.isFinite(p.createdAt) && Number.isFinite(p.finishedAt) && p.finishedAt >= p.createdAt)
    .map((p) => (p.finishedAt - p.createdAt) / HOUR).sort((a, b) => a - b);
  if (spans.length < MIN_ANSWERS) return null;
  const q = (p) => spans[Math.min(spans.length - 1, Math.ceil(p * spans.length) - 1)];
  return { medianHours: Math.max(1, q(0.5)), p90Hours: Math.max(2, q(0.9)), projects: spans.length };
}
