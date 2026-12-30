#!/usr/bin/env node
/**
 * SUPA-499: reconcile counted helper and turn usage by Eastern day from the readable numeric sources, compare the
 * hourly cache sheet, and compare one project's sheet row with pinned simulator outputs. Numbers and metadata only;
 * no prompt, answer or conversation text is read or written.
 *
 * Inputs:
 *  - a numeric telemetry snapshot from `scripts/project-cost-telemetry.mjs` (counted Cloudflare Observability
 *    `answer_use` on `context-bot-runner` and `login_out` on `context-mcp`);
 *  - `data/bots/project-days.csv` (one row per Eastern day, project and part; dollars rounded to cents per row);
 *  - `data/bots/cache-hours.csv` (one row per UTC hour, fresh+cacheWrite and cacheRead only);
 *  - optional pinned simulator outputs JSON (`--sim`) with one helper row (`--project`, `--day`).
 *
 * What it deliberately does not claim:
 *  - project ids: `answer_use` logs only how many projects a helper named, and `login_out` helper lines here report
 *    `projects: 0`; project-days.csv is the only place project ids exist, so per-project matching is not attempted;
 *  - hourly per-project totals: cache-hours.csv has no project or part columns;
 *  - codex/server pricing: `login_out` codex lines carry no logged dollars, so their workspace micro-USD is computed
 *    the way `apps/mcp/src/botRunner/spend.js` `spendMicroUsd` does (OpenAI's cached input is charged at full input
 *    price, see `packages/shared/src/answerUsage.cjs` `tokenSplit`);
 *  - rounded dollars: project-days.csv stores cents, so unrounded sheet dollars are not available from the sheet.
 *
 *   node scripts/project-cost-reconcile.mjs --snapshot numeric.json --sheet project-days.csv --cache cache-hours.csv \
 *     [--sim simulation-pin.json --project SUPA-501 --day 2026-12-28] [--out report.json] [--replay]
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

/** Eastern day (YYYY-MM-DD) for a UTC millisecond timestamp; handles DST because the zone is named. */
const ET_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
export const easternDay = (ms) => ET_DAY.format(new Date(ms));
export const utcHour = (ms) => Math.floor(ms / 3_600_000) * 3_600_000;

/** Prices per million tokens used to reproduce workspace micro-USD for lines with no logged dollars. */
const MODEL_PRICE = Object.freeze({
  "gpt-6-luna": { inPerM: 0.1, outPerM: 0.5 },
  "gpt-6.1-terra": { inPerM: 1, outPerM: 5 },
  "gpt-5.4": { inPerM: 2.5, outPerM: 15 },
  "gpt-5.4-mini": { inPerM: 0.75, outPerM: 4.5 },
  "gpt-6.3-astra": { inPerM: 8, outPerM: 40 },
  "gpt-5.5": { inPerM: 5, outPerM: 30 },
  "deepseek-flash": { inPerM: 0.3, outPerM: 1.2 },
  "deepseek-v4-pro": { inPerM: 1.32, outPerM: 3.96 },
  "claude-haiku-5-5": { inPerM: 0.1, outPerM: 0.5 },
  "claude-sonnet-5-6": { inPerM: 2, outPerM: 10 },
  "claude-opus-5-6": { inPerM: 4, outPerM: 20 },
});
/** Unlisted models are counted at Claude Opus 5.6's rates (`apps/mcp/src/botRunner/spend.js` UNLISTED). */
const UNLISTED = MODEL_PRICE["claude-opus-5-6"];
/** OpenRouter list price (`infra/bot-runner/src/openRouter.js` OPENROUTER_PRICE). */
export const OPENROUTER_PRICE = Object.freeze({ inPerM: 0.15, cachePerM: 0.003, cacheWritePerM: 0.15, outPerM: 0.6 });
/** Pareto Inference's listed DeepSeek Flash rates recorded in the project's about.md on Dec 30, 2026. */
export const PARETO_RATES = Object.freeze({ inPerM: 0.0549, cachePerM: 0.0011, outPerM: 0.2196 });
/** The simulator's DeepSeek Flash list rates (`infra/bot-runner/sim/tokens.mjs`). */
export const SIMULATOR_RATES = Object.freeze({ inPerM: 0.15, cachePerM: 0.003, outPerM: 0.6 });

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const tokensOf = (e) => ({ fresh: e.fresh ?? 0, cacheWrite: e.cacheWrite ?? 0, cacheRead: e.cacheRead ?? 0, output: e.output ?? 0 });
const sumTokens = (e) => {
  const t = tokensOf(e);
  return t.fresh + t.cacheWrite + t.cacheRead + t.output;
};

/** A counted line whose numeric fields are usable; sibling log lines returned with an invocation are left out. */
export function isCountedEvent(e) {
  if (e === null || typeof e !== "object") return false;
  if (!Number.isFinite(e.timestamp)) return false;
  const tokens = tokensOf(e);
  if (!Object.values(tokens).every(isCount)) return false;
  if (e.event === "answer_use") return e.counted === true;
  if (e.event === "login_out") return e.outcome === "counted" && typeof e.kind === "string" && sumTokens(e) > 0;
  return false;
}

/**
 * Deduplicate counted lines by source event and Cloudflare request id. One request id is one answer; repeated lines
 * for the same request are dropped. Returns the kept events and how many duplicates or missing ids were seen.
 */
export function dedupeEvents(events) {
  const kept = new Map();
  let duplicatesDropped = 0;
  let missingRequestId = 0;
  for (const e of events) {
    if (!isCountedEvent(e)) continue;
    if (typeof e.requestId !== "string" || e.requestId === "") {
      missingRequestId += 1;
      kept.set(`anonymous:${kept.size}`, e);
      continue;
    }
    const key = `${e.event}:${e.requestId}`;
    if (kept.has(key)) duplicatesDropped += 1;
    else kept.set(key, e);
  }
  return {
    events: [...kept.values()].sort((a, b) => a.timestamp - b.timestamp || String(a.requestId).localeCompare(String(b.requestId))),
    duplicatesDropped,
    missingRequestId,
  };
}

/** Whole micro-USD the workspace records for one answer, following `answerCount.js`, `loginOut.js` and `spend.js`. */
export function workspaceMicroUsd(e) {
  if (e.event === "answer_use" || e.kind === "openrouter") {
    if (Number.isFinite(e.usd)) return Math.ceil(e.usd * 1e6);
    const t = tokensOf(e);
    const p = OPENROUTER_PRICE;
    return Math.ceil(t.fresh * p.inPerM + t.cacheWrite * p.cacheWritePerM + t.cacheRead * p.cachePerM + t.output * p.outPerM);
  }
  const price = MODEL_PRICE[String(e.model ?? "").replace(/-\d{8}$/, "")] ?? UNLISTED;
  const t = tokensOf(e);
  // OpenAI/codex raw `input` includes cached input (tokenSplit moves it out of fresh and into cacheRead); spend.js
  // charges all raw input at the full input price. Anthropic-style lines keep cacheRead separate at 0.1x.
  const weightedIn = e.kind === "codex"
    ? t.fresh + t.cacheRead + 1.25 * t.cacheWrite
    : t.fresh + 0.1 * t.cacheRead + 1.25 * t.cacheWrite;
  return Math.ceil(weightedIn * price.inPerM + t.output * price.outPerM);
}

const nanoOf = (usd) => (Number.isFinite(usd) ? Math.round(usd * 1e9) : 0);
export const usdString = (nano, places = 9) => {
  const sign = nano < 0 ? "-" : "";
  const abs = Math.abs(nano);
  const whole = Math.floor(abs / 1e9);
  const frac = String(abs % 1e9).padStart(9, "0");
  if (places === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${frac.slice(0, places)}`;
};
const roundTo = (value, places = 6) => Number(value.toFixed(places));
const pct = (error, base) => (base === 0 ? null : roundTo((error / base) * 100, 2));

/** One source bucket of events with integer token counts and exact nano-USD sums. */
function emptyBucket() {
  return { answers: 0, fresh: 0, cacheWrite: 0, cacheRead: 0, output: 0, loggedUsdNano: 0, loggedUsdAnswers: 0, workspaceMicroUsd: 0, billedAnswers: 0 };
}
function addToBucket(bucket, e) {
  const t = tokensOf(e);
  bucket.answers += 1;
  bucket.fresh += t.fresh;
  bucket.cacheWrite += t.cacheWrite;
  bucket.cacheRead += t.cacheRead;
  bucket.output += t.output;
  if (Number.isFinite(e.usd)) {
    bucket.loggedUsdNano += nanoOf(e.usd);
    bucket.loggedUsdAnswers += 1;
  }
  if (e.billed === true) bucket.billedAnswers += 1;
  bucket.workspaceMicroUsd += workspaceMicroUsd(e);
}
function finishBucket(b) {
  return {
    answers: b.answers,
    fresh: b.fresh,
    cacheWrite: b.cacheWrite,
    cacheRead: b.cacheRead,
    cachedTokens: b.cacheRead,
    newTokens: b.fresh + b.cacheWrite,
    output: b.output,
    outputTokens: b.output,
    loggedUsd: usdString(b.loggedUsdNano, 6),
    loggedUsdAnswers: b.loggedUsdAnswers,
    billedAnswers: b.billedAnswers,
    workspaceUsd: usdString(b.workspaceMicroUsd * 1000, 6),
    workspaceMicroUsd: b.workspaceMicroUsd,
  };
}

/** Daily and hourly log summaries from a numeric telemetry snapshot. */
export function summarizeEvents(rawEvents) {
  const { events, duplicatesDropped, missingRequestId } = dedupeEvents(rawEvents);
  const daily = new Map();
  const hourly = new Map();
  const all = emptyBucket();
  for (const e of events) {
    const day = easternDay(e.timestamp);
    const part = e.part === "helper" || e.part === "turn" ? e.part : "unattributed";
    const source = e.event === "answer_use" ? "cloud_answer_use" : (e.kind === "openrouter" ? "server_openrouter" : `server_${e.kind}`);
    const hour = utcHour(e.timestamp);
    if (!daily.has(day)) daily.set(day, { helper: { total: emptyBucket(), bySource: new Map() }, turn: { total: emptyBucket(), bySource: new Map() }, unattributed: { total: emptyBucket(), bySource: new Map() } });
    const dayEntry = daily.get(day)[part];
    addToBucket(dayEntry.total, e);
    if (!dayEntry.bySource.has(source)) dayEntry.bySource.set(source, emptyBucket());
    addToBucket(dayEntry.bySource.get(source), e);
    addToBucket(all, e);
    if (!hourly.has(hour)) hourly.set(hour, emptyBucket());
    addToBucket(hourly.get(hour), e);
  }
  const days = {};
  for (const day of [...daily.keys()].sort()) {
    const entry = daily.get(day);
    days[day] = {};
    for (const part of ["helper", "turn", "unattributed"]) {
      const bySource = {};
      for (const name of [...entry[part].bySource.keys()].sort()) bySource[name] = finishBucket(entry[part].bySource.get(name));
      days[day][part] = { total: finishBucket(entry[part].total), bySource };
    }
  }
  const hours = {};
  for (const hour of [...hourly.keys()].sort((a, b) => a - b)) hours[new Date(hour).toISOString()] = finishBucket(hourly.get(hour));
  return { events: events.length, duplicatesDropped, missingRequestId, total: finishBucket(all), days, hours, rawEvents: events };
}

/** Minimal CSV parser for the two sheets (quoted fields allowed, no embedded newlines). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field); field = ""; if (row.some((v) => v !== "")) rows.push(row); row = []; }
    else if (ch !== "\r") field += ch;
  }
  if (field !== "" || row.length > 0) { row.push(field); if (row.some((v) => v !== "")) rows.push(row); }
  return rows;
}
const num = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`not a number: ${JSON.stringify(value)}`);
  return n;
};
export function parseProjectDays(text) {
  const rows = parseCsv(text);
  const header = rows.shift() ?? [];
  const at = (name) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`project-days.csv is missing column ${name}`);
    return i;
  };
  const col = { day: at("day"), id: at("id"), project: at("project"), part: at("part"), runs: at("runs"), answers: at("answers"), new_tokens: at("new_tokens"), cached_tokens: at("cached_tokens"), output_tokens: at("output_tokens"), list_usd: at("list_usd"), bot: at("bot") };
  return rows.map((r) => ({
    day: r[col.day], id: r[col.id] ?? "", project: r[col.project] ?? "", part: r[col.part] ?? "", bot: r[col.bot] ?? "",
    runs: num(r[col.runs]), answers: num(r[col.answers]), newTokens: num(r[col.new_tokens]), cachedTokens: num(r[col.cached_tokens]), outputTokens: num(r[col.output_tokens]), listUsdCents: Math.round(num(r[col.list_usd]) * 100),
  }));
}
export function parseCacheHours(text) {
  const rows = parseCsv(text);
  const header = rows.shift() ?? [];
  const at = (name) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`cache-hours.csv is missing column ${name}`);
    return i;
  };
  const col = { hour: at("hour"), new_tokens: at("new_tokens"), cached_tokens: at("cached_tokens") };
  return rows.map((r) => ({ hour: r[col.hour], hourMs: Date.parse(r[col.hour]), newTokens: num(r[col.new_tokens]), cachedTokens: num(r[col.cached_tokens]) }));
}

function emptySheetBucket() {
  return { rows: 0, runs: 0, answers: 0, newTokens: 0, cachedTokens: 0, outputTokens: 0, listUsdCents: 0 };
}
function addSheetRow(bucket, r) {
  bucket.rows += 1;
  bucket.runs += r.runs;
  bucket.answers += r.answers;
  bucket.newTokens += r.newTokens;
  bucket.cachedTokens += r.cachedTokens;
  bucket.outputTokens += r.outputTokens;
  bucket.listUsdCents += r.listUsdCents;
}
function finishSheetBucket(b) {
  return { ...b, listUsd: usdString(b.listUsdCents * 1e7, 2), listUsdCents: b.listUsdCents, roundingBoundMicroUsd: b.rows * 5000 };
}

/** Sheet totals by day and part, keeping helper rows split into project-id, no-id and none rows. */
export function summarizeSheet(rows) {
  const byDay = new Map();
  for (const r of rows) {
    if (!byDay.has(r.day)) byDay.set(r.day, { helper: emptySheetBucket(), turn: emptySheetBucket(), split: { project: emptySheetBucket(), noId: emptySheetBucket(), none: emptySheetBucket() } });
    const entry = byDay.get(r.day);
    if (r.part === "helper") {
      addSheetRow(entry.helper, r);
      if (r.id !== "") addSheetRow(entry.split.project, r);
      else if (r.project === "no id") addSheetRow(entry.split.noId, r);
      else addSheetRow(entry.split.none, r);
    } else if (r.part === "turn") addSheetRow(entry.turn, r);
  }
  const out = {};
  for (const day of [...byDay.keys()].sort()) {
    const entry = byDay.get(day);
    out[day] = {
      helper: finishSheetBucket(entry.helper),
      turn: finishSheetBucket(entry.turn),
      helperSplit: { project: finishSheetBucket(entry.split.project), noId: finishSheetBucket(entry.split.noId), none: finishSheetBucket(entry.split.none) },
    };
  }
  return out;
}

/** Exact micro-USD comparison between a sheet bucket (cents) and workspace micro-USD. */
function usdDiff(sheet, log) {
  const sheetMicro = sheet.listUsdCents * 10_000;
  const diff = sheetMicro - log.workspaceMicroUsd;
  return {
    sheetMinusWorkspaceMicroUsd: diff,
    sheetMinusWorkspaceUsd: usdString(diff * 1000, 6),
    withinRowRounding: Math.abs(diff) <= sheet.roundingBoundMicroUsd,
    roundingBoundMicroUsd: sheet.roundingBoundMicroUsd,
  };
}
function diffCounts(sheet, log) {
  return {
    answers: sheet.answers - log.answers,
    newTokens: sheet.newTokens - log.newTokens,
    cachedTokens: sheet.cachedTokens - log.cachedTokens,
    outputTokens: sheet.outputTokens - log.outputTokens,
    runs: sheet.runs,
  };
}

export function reconcileAvailability(sheetRows, logSummary) {
  const sheetSummary = summarizeSheet(sheetRows);
  const allDays = [...new Set([...Object.keys(sheetSummary), ...Object.keys(logSummary.days)])].sort();
  const empty = () => ({ total: finishBucket(emptyBucket()), bySource: {} });
  const days = {};
  for (const day of allDays) {
    const sheet = sheetSummary[day] ?? { helper: finishSheetBucket(emptySheetBucket()), turn: finishSheetBucket(emptySheetBucket()), helperSplit: { project: finishSheetBucket(emptySheetBucket()), noId: finishSheetBucket(emptySheetBucket()), none: finishSheetBucket(emptySheetBucket()) } };
    const logs = logSummary.days[day] ?? { helper: empty(), turn: empty(), unattributed: empty() };
    days[day] = {
      sheet: { helper: sheet.helper, turn: sheet.turn, helperSplit: sheet.helperSplit },
      logs: { helper: logs.helper, turn: logs.turn, unattributed: logs.unattributed },
      difference: {
        helper: { ...diffCounts(sheet.helper, logs.helper.total), ...usdDiff(sheet.helper, logs.helper.total) },
        turn: { ...diffCounts(sheet.turn, logs.turn.total), ...usdDiff(sheet.turn, logs.turn.total) },
      },
    };
  }
  return days;
}

/**
 * Where the first hourly row's exact totals begin inside its UTC hour. The hourly table began mid-hour; scanning
 * backwards for the first event whose cumulative sum equals the published row shows the cut without guessing a deploy time.
 */
export function coverageStartInHour(hourEvents, targetNew, targetCached) {
  let n = 0, newTokens = 0, cachedTokens = 0;
  for (let i = hourEvents.length - 1; i >= 0; i -= 1) {
    const e = hourEvents[i];
    const t = tokensOf(e);
    n += 1; newTokens += t.fresh + t.cacheWrite; cachedTokens += t.cacheRead;
    if (newTokens === targetNew && cachedTokens === targetCached) {
      const before = hourEvents.slice(0, i);
      const excluded = before.reduce((s, x) => { const b = tokensOf(x); return { events: s.events + 1, newTokens: s.newTokens + b.fresh + b.cacheWrite, cachedTokens: s.cachedTokens + b.cacheRead }; }, { events: 0, newTokens: 0, cachedTokens: 0 });
      return { exactMatch: true, startTimestamp: new Date(e.timestamp).toISOString(), includedEvents: n, excludedEvents: excluded.events, excludedNewTokens: excluded.newTokens, excludedCachedTokens: excluded.cachedTokens };
    }
  }
  return { exactMatch: false, startTimestamp: null, includedEvents: null, excludedEvents: null, excludedNewTokens: null, excludedCachedTokens: null };
}

export function reconcileCacheHours(cacheRows, logSummary) {
  const hours = [];
  for (const r of cacheRows) {
    const log = logSummary.hours[r.hour] ?? { newTokens: 0, cachedTokens: 0, answers: 0 };
    hours.push({
      hour: r.hour,
      cacheNewTokens: r.newTokens,
      cacheCachedTokens: r.cachedTokens,
      logNewTokens: log.newTokens,
      logCachedTokens: log.cachedTokens,
      logAnswers: log.answers,
      diffNewTokens: r.newTokens - log.newTokens,
      diffCachedTokens: r.cachedTokens - log.cachedTokens,
    });
  }
  let firstRowCoverage = null;
  if (cacheRows.length > 0) {
    const first = cacheRows[0];
    const hourEvents = (logSummary.rawEvents ?? []).filter((e) => utcHour(e.timestamp) === first.hourMs);
    firstRowCoverage = { hour: first.hour, ...coverageStartInHour(hourEvents, first.newTokens, first.cachedTokens) };
  }
  const totals = hours.reduce((s, h) => ({
    cacheNewTokens: s.cacheNewTokens + h.cacheNewTokens,
    cacheCachedTokens: s.cacheCachedTokens + h.cacheCachedTokens,
    logNewTokens: s.logNewTokens + h.logNewTokens,
    logCachedTokens: s.logCachedTokens + h.logCachedTokens,
    diffNewTokens: s.diffNewTokens + h.diffNewTokens,
    diffCachedTokens: s.diffCachedTokens + h.diffCachedTokens,
  }), { cacheNewTokens: 0, cacheCachedTokens: 0, logNewTokens: 0, logCachedTokens: 0, diffNewTokens: 0, diffCachedTokens: 0 });
  let coveredFromCounterStart = null;
  if (cacheRows.length > 0 && firstRowCoverage?.exactMatch) {
    const from = Date.parse(firstRowCoverage.startTimestamp);
    const to = cacheRows.at(-1).hourMs + 3_600_000;
    const covered = (logSummary.rawEvents ?? []).filter((e) => e.timestamp >= from && e.timestamp < to)
      .reduce((s, e) => { const t = tokensOf(e); return { events: s.events + 1, newTokens: s.newTokens + t.fresh + t.cacheWrite, cachedTokens: s.cachedTokens + t.cacheRead }; }, { events: 0, newTokens: 0, cachedTokens: 0 });
    coveredFromCounterStart = {
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
      events: covered.events,
      logNewTokens: covered.newTokens,
      logCachedTokens: covered.cachedTokens,
      cacheNewTokens: totals.cacheNewTokens,
      cacheCachedTokens: totals.cacheCachedTokens,
      diffNewTokens: totals.cacheNewTokens - covered.newTokens,
      diffCachedTokens: totals.cacheCachedTokens - covered.cachedTokens,
    };
  }
  return { hours, sums: totals, firstRowCoverage, coveredFromCounterStart };
}

/** Sheet USD from tokens at one listed rate table; an estimate because the sheet holds rounded tokens and prices. */
export function usdAtRates(row, rates) {
  return (row.newTokens * rates.inPerM + row.cachedTokens * rates.cachePerM + row.outputTokens * rates.outPerM) / 1e6;
}

function errorOf(simulated, actual) {
  if (!Number.isFinite(simulated) || !Number.isFinite(actual)) return { absolute: null, relativePercent: null };
  const absolute = simulated - actual;
  return { absolute: roundTo(absolute, 6), relativePercent: pct(absolute, actual) };
}

/** Compare one project's Eastern-day sheet row against pinned simulator comparison figures (helper-only). */
export function compareSimulation(row, sim) {
  const actualRecordedUsd = row.listUsdCents / 100;
  const actualParetoEstimate = usdAtRates(row, PARETO_RATES);
  const actualSimulatorRateEstimate = usdAtRates(row, SIMULATOR_RATES);
  const tokensTotal = row.newTokens + row.cachedTokens + row.outputTokens;
  const comparisons = (sim.comparators ?? []).map((c) => ({
    label: c.label,
    simulatedHelperUsd: c.helper_usd,
    simulatedHelperAnswers: c.helper_answers,
    usdRecorded: {
      actual: roundTo(actualRecordedUsd, 2),
      absoluteError: errorOf(c.helper_usd, actualRecordedUsd).absolute,
      relativePercent: errorOf(c.helper_usd, actualRecordedUsd).relativePercent,
    },
    usdAtSimulatorRatesEstimate: {
      actualEstimate: roundTo(actualSimulatorRateEstimate, 6),
      absoluteError: errorOf(c.helper_usd, actualSimulatorRateEstimate).absolute,
      relativePercent: errorOf(c.helper_usd, actualSimulatorRateEstimate).relativePercent,
      label: "estimate: actual tokens repriced at simulator list rates",
    },
    helperAnswers: {
      actual: row.answers,
      absoluteError: errorOf(c.helper_answers, row.answers).absolute,
      relativePercent: errorOf(c.helper_answers, row.answers).relativePercent,
    },
    helperTokens: {
      actual: tokensTotal,
      simulated: null,
      absoluteError: null,
      relativePercent: null,
      note: "N/A: the pinned simulator prints helper answers and helper dollars but not helper-only tokens; its tokens figure is all-in and includes a share of main chats",
    },
  }));
  return {
    project: sim.project,
    day: sim.day,
    row: {
      runs: row.runs,
      answers: row.answers,
      newTokens: row.newTokens,
      cachedTokens: row.cachedTokens,
      outputTokens: row.outputTokens,
      totalTokens: tokensTotal,
      listUsdRecorded: roundTo(actualRecordedUsd, 2),
      listUsdRoundingInterval: [roundTo(actualRecordedUsd - 0.005, 3), roundTo(actualRecordedUsd + 0.005, 3)],
      paretoRatesUsdEstimate: roundTo(actualParetoEstimate, 6),
      paretoEstimateMatchesDisplayedCents: Math.abs(actualParetoEstimate - actualRecordedUsd) < 0.005,
      simulatorRatesUsdEstimate: roundTo(actualSimulatorRateEstimate, 6),
    },
    errorDefinition: "absolute error = simulated - actual; relativePercent = (simulated - actual) / actual * 100",
    comparisons,
    caveats: sim.caveats ?? [],
  };
}

/** The whole deterministic report object from the readable inputs. */
export function buildReport({ snapshot, projectDaysText, cacheHoursText, sim = null }) {
  const events = Array.isArray(snapshot) ? snapshot : snapshot.events;
  const logSummary = summarizeEvents(events);
  const sheetRows = parseProjectDays(projectDaysText);
  const cacheRows = parseCacheHours(cacheHoursText);
  const report = {
    sources: {
      snapshotFetchedAt: Array.isArray(snapshot) ? null : snapshot.fetchedAt ?? null,
      snapshotEvents: logSummary.events,
      duplicatesDropped: logSummary.duplicatesDropped,
      missingRequestId: logSummary.missingRequestId,
      sheetRows: sheetRows.length,
      cacheHourRows: cacheRows.length,
      easternDayBoundary: "America/New_York calendar day; 2026-12-27..2026-12-30 are EST = UTC-5, so a day starts at 05:00Z",
    },
    totals: { counted: logSummary.total },
    days: reconcileAvailability(sheetRows, logSummary),
    cacheHours: reconcileCacheHours(cacheRows, logSummary),
  };
  if (sim !== null) {
    const target = sheetRows.find((r) => r.part === "helper" && r.id === sim.project && r.day === sim.day);
    if (!target) throw new Error(`project-days.csv has no helper row for ${sim.project} on ${sim.day}`);
    report.simulation = compareSimulation(target, sim);
  }
  return sortKeysDeep(report);
}
function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value === null || typeof value !== "object") return value;
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = sortKeysDeep(value[key]);
  return out;
}

function parseArgs(argv) {
  const args = { replay: false };
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i];
    if (name === "--replay") { args.replay = true; continue; }
    if (!name.startsWith("--")) throw new Error(`unexpected argument ${name}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value`);
    args[name.slice(2)] = value;
    i += 1;
  }
  if (!args.snapshot || !args.sheet || !args.cache) throw new Error("usage: project-cost-reconcile.mjs --snapshot <json> --sheet <project-days.csv> --cache <cache-hours.csv> [--sim <json> --project <id> --day <YYYY-MM-DD>] [--out <report.json>] [--replay]");
  return args;
}

export function runCli(argv, { stdout = console.log, stderr = console.error } = {}) {
  let args;
  try { args = parseArgs(argv); } catch (error) { stderr(error.message); return 2; }
  if ((args.project === undefined) !== (args.day === undefined)) { stderr("--project and --day go together"); return 2; }
  const load = () => {
    const snapshot = JSON.parse(readFileSync(resolve(args.snapshot), "utf8"));
    const projectDaysText = readFileSync(resolve(args.sheet), "utf8");
    const cacheHoursText = readFileSync(resolve(args.cache), "utf8");
    const sim = args.sim ? JSON.parse(readFileSync(resolve(args.sim), "utf8")) : null;
    if (sim && args.project && args.day) { sim.project = args.project; sim.day = args.day; }
    return JSON.stringify(buildReport({ snapshot, projectDaysText, cacheHoursText, sim }));
  };
  const first = load();
  if (args.replay) {
    const second = load();
    if (first !== second) { stderr("replay mismatch: repeated computation differs"); return 1; }
    if (args.out && existsSync(resolve(args.out))) {
      const existing = readFileSync(resolve(args.out), "utf8");
      if (existing !== first + "\n") { stderr("replay mismatch: existing report differs from recomputation"); return 1; }
      stderr(`replay identical: ${Buffer.byteLength(existing)} bytes unchanged`);
    } else if (args.out) {
      writeFileSync(resolve(args.out), first + "\n");
      stderr(`replay identical: first write, ${Buffer.byteLength(first) + 1} bytes`);
    } else stderr(`replay identical: ${Buffer.byteLength(first)} bytes`);
  } else if (args.out) writeFileSync(resolve(args.out), first + "\n");
  stdout(first);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = runCli(process.argv.slice(2));
