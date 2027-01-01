/**
 * Working a metric formula out over dataset sheets.
 *
 * `evaluate(ast, ctx)` → `{ value, status, note? }`, status `ok`, `no_data`
 * (an aggregate other than count found nothing in the window, or a division whose denominator's aggregates
 * found no rows in the window) or `error`
 * (with a note in plain words). It never throws.
 *
 * ctx:
 * - `rowsOf(source, dataset)` → a parsed sheet `{ columns, rows }` (as
 *   `sheets/csv.js` reads it), or null. Null means missing **or** not visible
 *   to this reader, and the two read the same — "can't read source/dataset" —
 *   so a metric never tells anyone a sheet they cannot see exists. A rowsOf
 *   that throws or returns something else reads the same way too.
 * - `every`: the period (`windows.js`); `now`: the time (default: now).
 * - `on`: the date column that places a row in time; without it, each
 *   sheet's first date column does.
 * - `dates`: a WeakMap a caller working out several formulas over the same
 *   sheets hands to each, so a date column is read once for all of them
 *   (default: once per call). Its sheets must not change while it is kept.
 *
 * Per row, a date minus a date is minutes; numbers follow csv.js (`$` and
 * commas dropped), a checkbox is 1 or 0, and a row whose cell is empty or not
 * a number is left out. `count(column)` counts the filled cells, and count
 * over arithmetic the rows it could be worked out for.
 * `latest` is the value from the newest row in the window by that date column (on a tie, the later row).
 * Dividing by zero, or a result too large to be a number, is an error.
 */

import sheetCsv from "../../shared/src/sheetCsv.cjs";
import { columnKey, parseFormula } from "./parse.js";
import { parseEvery, toMs, windowsMs } from "./windows.js";

const { cellText, dateMs, typedValue } = sheetCsv;

/** The columns of a "right now" metric's own sheet, which the sync keeps hourly beside its note. */
export const KEPT_HOUR = "hour";
export const KEPT_VALUE = "value";

class Stop {
  constructor(note) {
    this.note = note;
  }
}

const EMPTY = Symbol("empty");

const nameOf = (source, dataset) => `${source}/${dataset}`;

/** One reader's sheets for one evaluation (or a whole series): each asked for once. */
function sheetReader(rowsOf, dates) {
  const cache = new Map();
  return (source, dataset) => {
    const key = `${source}\u0000${dataset}`;
    if (!cache.has(key)) {
      let sheet = null;
      try {
        const got = typeof rowsOf === "function" ? rowsOf(source, dataset) : null;
        if (got && Array.isArray(got.columns) && Array.isArray(got.rows)) sheet = prepare(got, dates);
      } catch {
        sheet = null;
      }
      cache.set(key, sheet);
    }
    const sheet = cache.get(key);
    if (!sheet) throw new Stop(`can't read ${nameOf(source, dataset)}`);
    return sheet;
  };
}

function prepare(sheet, dates) {
  const byKey = new Map();
  for (const column of sheet.columns) {
    if (!column || typeof column.name !== "string") continue;
    const key = columnKey(column.name);
    if (!byKey.has(key)) byKey.set(key, { name: column.name, type: typeof column.type === "string" ? column.type : "text" });
  }
  const firstDate = sheet.columns.find((c) => c && c.type === "date" && typeof c.name === "string") ?? null;
  return { byKey, firstDate: firstDate ? byKey.get(columnKey(firstDate.name)) : null, rows: sheet.rows, dates };
}

/**
 * A date column read once: each row's time in ms (NaN where it is not a date), the earliest and the latest. Every window of every
 * aggregate places every row by it, so reading the text each time was two thirds of the work of a large sheet.
 */
function timesOf(sheet, column) {
  let columns = sheet.dates.get(sheet.rows);
  if (columns === undefined) sheet.dates.set(sheet.rows, (columns = new Map()));
  let times = columns.get(column.name);
  if (times === undefined) {
    const at = new Float64Array(sheet.rows.length);
    let first = Infinity;
    let last = -Infinity;
    for (let n = 0; n < at.length; n += 1) {
      at[n] = dateMs(cell(sheet.rows[n], column));
      if (at[n] < first) first = at[n];
      if (at[n] > last) last = at[n];
    }
    columns.set(column.name, (times = { at, first, last }));
  }
  return times;
}

/** The newest date in a sheet's first date column, in ms, or null; `dates` as `evaluate` takes it. */
export function newestRowAt(sheet, dates = new WeakMap()) {
  const { firstDate, rows } = prepare(sheet);
  if (firstDate === null) return null;
  const { last } = timesOf({ rows, dates }, firstDate);
  return Number.isFinite(last) ? last : null;
}

function cell(row, column) {
  if (!row || typeof row !== "object" || !Object.hasOwn(row, column.name)) return "";
  return cellText(row[column.name]).trim();
}

function columnIn(sheet, name, where) {
  const column = sheet.byKey.get(columnKey(name));
  if (!column) throw new Stop(`no column "${name}" in ${where}`);
  return column;
}

/** A per-row value: `{ date: ms }`, a number, or EMPTY. */
function rowValue(node, row, columns) {
  switch (node.type) {
    case "number":
      return node.value;
    case "ref": {
      const column = columns.get(node);
      const text = cell(row, column);
      if (text === "") return EMPTY;
      if (column.type === "date") {
        const ms = dateMs(text);
        return Number.isNaN(ms) ? EMPTY : { date: ms, column: column.name };
      }
      if (column.type === "checkbox") return text === "true" ? 1 : text === "false" ? 0 : EMPTY;
      const n = typedValue("number", text);
      return typeof n === "number" && Number.isFinite(n) ? n : EMPTY;
    }
    case "binary": {
      const left = rowValue(node.left, row, columns);
      const right = rowValue(node.right, row, columns);
      if (left === EMPTY || right === EMPTY) return EMPTY;
      const leftDate = typeof left === "object";
      const rightDate = typeof right === "object";
      if (leftDate || rightDate) {
        if (node.op === "-" && leftDate && rightDate) return (left.date - right.date) / 60_000;
        const date = leftDate ? left.column : right.column;
        throw new Stop(`${date} is a date: subtract another date from it to get minutes`);
      }
      return arithmetic(node.op, left, right);
    }
    default:
      throw new Stop("the formula could not be read");
  }
}

function arithmetic(op, a, b) {
  if (op === "/" && b === 0) throw new Stop("divides by 0");
  const out = op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : op === "/" ? a / b : Number.NaN;
  if (!Number.isFinite(out)) throw new Stop("the result is too large to show");
  return out;
}

/** The nearest-rank percentile: the smallest value at least `share` of the values are at or under. */
function percentile(sorted, share) {
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}

function aggregate(fn, values, count) {
  if (fn === "count") return count;
  if (!values.length) return null;
  let out;
  if (fn === "sum" || fn === "average") {
    let total = 0;
    for (const v of values) total += v;
    out = fn === "sum" ? total : total / values.length;
  } else if (fn === "min" || fn === "max") {
    out = values[0];
    for (const v of values) if (fn === "min" ? v < out : v > out) out = v;
  } else {
    const sorted = [...values].sort((a, b) => a - b);
    if (fn === "p95") out = percentile(sorted, 0.95);
    else if (fn === "p90") out = percentile(sorted, 0.9);
    else {
      const mid = sorted.length >> 1;
      out = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
  }
  if (!Number.isFinite(out)) throw new Stop("the result is too large to show");
  return out;
}

function refsIn(node, out = []) {
  if (node.type === "ref") out.push(node);
  else if (node.type === "binary") {
    refsIn(node.left, out);
    refsIn(node.right, out);
  }
  return out;
}

function evalAggregate(node, env) {
  const where = nameOf(node.source, node.dataset);
  const sheet = env.read(node.source, node.dataset);
  // A "right now" formula reads every row as it stands; any other places each row in the window by its date.
  const placeBy = env.whole ? null : env.on ? columnIn(sheet, env.on, where) : sheet.firstDate;
  if (!env.whole && !placeBy) throw new Stop(`${where} has no date column to place its rows in time`);
  // latest() picks its row by time, so it needs the date column even over the rows as they stand.
  const timeBy = node.fn === "latest" ? placeBy ?? (env.on ? columnIn(sheet, env.on, where) : sheet.firstDate) : null;
  if (node.fn === "latest" && !timeBy) throw new Stop(`${where} has no date column to place its rows in time`);
  const columns = new Map(refsIn(node.expr).map((ref) => [ref, columnIn(sheet, ref.column, where)]));
  const conds = (node.where ?? []).map((cond) => {
    if (!cond.expr) return { column: columnIn(sheet, cond.column, where), op: cond.op, value: String(cond.value) };
    for (const ref of refsIn(cond.expr)) columns.set(ref, columnIn(sheet, ref.column, where));
    return { expr: cond.expr, op: cond.op, value: Number(cond.value) };
  });
  // Picking rows by a column nobody has filled in yet (a sign-up's channel before it was recorded) says
  // nothing: no data, never a 0 that reads as a real count.
  if (conds.some((c) => c.op === "=" && !sheet.rows.some((row) => cell(row, c.column).trim() !== ""))) return null;
  const { from, to, current } = env.window ?? {};
  // A window that ends before the sheet's first dated row is from before anything was recorded: no data, not 0.
  const placed = placeBy === null ? null : timesOf(sheet, placeBy);
  const timed = timeBy === null ? null : timesOf(sheet, timeBy);
  if (placed !== null && Number.isFinite(to) && to <= placed.first) return null;
  const values = [];
  let latest = null;
  let latestAt = -Infinity;
  let count = 0;
  let inWindowRows = 0;
  // count(distinct …): each filled value once, by its text.
  const seen = node.distinct === true ? new Set() : null;
  for (let n = 0; n < sheet.rows.length; n += 1) {
    const row = sheet.rows[n];
    if (placed !== null) {
      const t = placed.at[n];
      if (Number.isNaN(t) || t < from || (current ? t > to : t >= to)) continue;
      inWindowRows += 1;
    }
    if (!conds.every((c) => (c.expr ? compares(rowValue(c.expr, row, columns), c.op, c.value) : sameValue(cell(row, c.column), c.value) === (c.op === "=")))) continue;
    if (seen !== null) {
      const v = node.expr.type === "ref" ? cell(row, columns.get(node.expr)).trim() : rowValue(node.expr, row, columns);
      if (v === EMPTY || v === "") continue;
      seen.add(typeof v === "object" ? `date:${v.date}` : String(v));
      continue;
    }
    // count(column) counts the filled cells, whatever they hold.
    if (node.fn === "count" && node.expr.type === "ref") {
      if (cell(row, columns.get(node.expr)) !== "") count += 1;
      continue;
    }
    const v = rowValue(node.expr, row, columns);
    if (v === EMPTY) continue;
    count += 1;
    if (node.fn === "count") continue;
    if (typeof v === "object") throw new Stop(`${v.column} is a date: subtract another date from it to get minutes`);
    if (timed !== null) {
      // The newest row wins; on the same time, the later row in the sheet.
      const at = timed.at[n];
      if (Number.isNaN(at)) continue;
      if (at >= latestAt) {
        latestAt = at;
        latest = v;
      }
      continue;
    }
    values.push(v);
  }
  // No row of the window at all: a division by this aggregate has no data (see evalNode).
  if (placeBy !== null && inWindowRows === 0 && env.empty) env.empty.add(node);
  if (timeBy !== null) return latest;
  return aggregate(node.fn, values, seen !== null ? seen.size : count);
}

/** A comparison condition: a row whose value is empty is left out, and a bare date is a mistake. */
function compares(value, op, limit) {
  if (value === EMPTY) return false;
  if (typeof value === "object") throw new Stop(`${value.column} is a date: subtract another date from it to get minutes`);
  return op === "<" ? value < limit : op === "<=" ? value <= limit : op === ">" ? value > limit : value >= limit;
}

/**
 * Whether a cell holds the condition's value: the same text (any case), or the same number. A quoted value ending in
 * `*` matches every cell that starts with the rest (`branch = "claude/*"`), so a row can be picked by a prefix; a bare
 * word can never hold a `*`, which reads as a sign.
 */
function sameValue(text, want) {
  const wanted = want.trim().toLowerCase();
  if (wanted.length > 1 && wanted.endsWith("*")) return text.trim().toLowerCase().startsWith(wanted.slice(0, -1));
  if (text.toLowerCase() === wanted) return true;
  const a = typedValue("number", text);
  const b = typedValue("number", want);
  return typeof a === "number" && typeof b === "number" && a === b;
}

/** number | null (no data); throws Stop for an error. Both sides are worked out, so an error is never hidden by no data. */
function evalNode(node, env) {
  if (!node || typeof node !== "object") throw new Stop("the formula could not be read");
  switch (node.type) {
    case "number":
      return node.value;
    case "agg":
      return evalAggregate(node, env);
    case "binary": {
      const left = evalNode(node.left, env);
      const right = evalNode(node.right, env);
      if (left === null && right === null) return null;
      // A sum or count beside another, in + or -: a period with no rows on one side adds nothing (bills this
      // month with no AI spend yet is the bills). * and / keep no data, since 0 there would change the answer.
      if (left === null || right === null) {
        if (node.op !== "+" && node.op !== "-") return null;
        return arithmetic(node.op, left ?? 0, right ?? 0);
      }
      // The window has no rows yet for the denominator (the current hour before its write): no data, not a
      // divide by 0. A 0 from rows that are there is still an error.
      const denominator = aggregatesIn(node.right);
      if (node.op === "/" && right === 0 && denominator.length > 0 && denominator.every((agg) => env.empty?.has(agg))) return null;
      return arithmetic(node.op, left, right);
    }
    default:
      throw new Stop("the formula could not be read");
  }
}

function inWindow(ast, env) {
  try {
    const value = evalNode(ast, { ...env, empty: new Set() });
    if (value === null) return { value: null, status: "no_data" };
    if (!Number.isFinite(value)) return { value: null, status: "error", note: "the result is too large to show" };
    return { value, status: "ok" };
  } catch (err) {
    if (err instanceof Stop) return { value: null, status: "error", note: err.note };
    return { value: null, status: "error", note: "the formula could not be worked out" };
  }
}

function aggregatesIn(node, out = []) {
  if (node?.type === "agg") out.push(node);
  else if (node?.type === "binary") {
    aggregatesIn(node.left, out);
    aggregatesIn(node.right, out);
  }
  return out;
}

/**
 * Whether a formula is a "right now" one: every sheet it reads has no date column (and no `on` names one), so
 * there is no table of events to work a past period out from, only the rows as they stand. A formula over a
 * sheet with dates and one without is refused, since its periods would mean two things. Throws Stop for a sheet
 * it can't read, before anything else is said, so a hidden sheet and a missing one still read alike.
 */
function modeOf(ast, env) {
  if (env.on) return "dated";
  let dated = null;
  let undated = null;
  for (const node of aggregatesIn(ast)) {
    const sheet = env.read(node.source, node.dataset);
    if (sheet.firstDate) dated ??= nameOf(node.source, node.dataset);
    else undated ??= nameOf(node.source, node.dataset);
  }
  if (dated !== null && undated !== null) throw new Stop(`${dated} has dates and ${undated} has none: a metric reads sheets of one kind`);
  return undated !== null ? "now" : "dated";
}

/** A Stop's answer, or the mode. */
function modeFor(ast, env) {
  try {
    return { mode: modeOf(ast, env) };
  } catch (err) {
    if (err instanceof Stop) return { fail: { value: null, status: "error", note: err.note } };
    return { fail: { value: null, status: "error", note: "the formula could not be worked out" } };
  }
}

/** The kept hourly readings of a "right now" metric (`hour`, `value`), as `[{at, value}]`, oldest first. */
function keptReadings(kept) {
  if (!kept || !Array.isArray(kept.rows)) return [];
  const out = [];
  for (const row of kept.rows) {
    if (!row || typeof row !== "object") continue;
    const at = dateMs(cellText(row[KEPT_HOUR]).trim());
    const value = typedValue("number", cellText(row[KEPT_VALUE]).trim());
    if (!Number.isNaN(at) && typeof value === "number" && Number.isFinite(value)) out.push({ at, value });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The last kept reading in a window, or no data. */
function keptIn(readings, window) {
  let found = null;
  for (const reading of readings) {
    if (reading.at < window.from || reading.at >= window.to) continue;
    found = reading;
  }
  return found === null ? { value: null, status: "no_data" } : { value: found.value, status: "ok" };
}

function start(ast, ctx) {
  const tree = typeof ast === "string" ? parseFormula(ast) : { ok: true, ast };
  if (!tree.ok) return { fail: { value: null, status: "error", note: tree.error.message } };
  if (!parseEvery(ctx?.every)) return { fail: { value: null, status: "error", note: `"${ctx?.every}" isn't a period: use hour, N hours, day, week, month or N days` } };
  const now = ctx.now === undefined ? Date.now() : toMs(ctx.now);
  if (!Number.isFinite(now)) return { fail: { value: null, status: "error", note: "the time to work it out at isn't a time" } };
  const on = typeof ctx.on === "string" && ctx.on.trim() ? ctx.on : null;
  return { ast: tree.ast, now, env: { read: sheetReader(ctx.rowsOf, ctx.dates ?? new WeakMap()), on } };
}

/**
 * The formula's value for the current window of `ctx.every`. A "right now" formula (`modeOf`) is its value over
 * the rows as they stand, marked `now: true`.
 */
export function evaluate(ast, ctx) {
  const run = start(ast, ctx);
  if (run.fail) return run.fail;
  const mode = modeFor(run.ast, run.env);
  if (mode.fail) return mode.fail;
  if (mode.mode === "now") return { ...inWindow(run.ast, { ...run.env, whole: true }), now: true };
  const [window] = windowsMs(ctx.every, run.now, 1);
  if (!window) return { value: null, status: "error", note: "the time to work it out at isn't a time" };
  return inWindow(run.ast, { ...run.env, window });
}

/**
 * The formula over the last `n` windows, oldest first: `[{ from, to, value, status, note? }]`. Each sheet is read
 * once. A "right now" formula can't be worked out for a past window, so each past one is the last hourly reading
 * the sync kept in it (`ctx.kept`, the metric's own sheet) and the current one is its value now.
 */
export function series(ast, ctx, n) {
  const run = start(ast, ctx);
  if (run.fail) return [];
  const mode = modeFor(run.ast, run.env);
  const windows = windowsMs(ctx.every, run.now, n);
  const at = (window, value) => ({ from: new Date(window.from).toISOString(), to: new Date(window.to).toISOString(), ...value });
  if (mode.fail) return windows.map((window) => at(window, mode.fail));
  if (mode.mode === "now") {
    const readings = keptReadings(ctx.kept);
    const live = inWindow(run.ast, { ...run.env, whole: true });
    return windows.map((window) => at(window, window.current ? live : keptIn(readings, window)));
  }
  return windows.map((window) => at(window, inWindow(run.ast, { ...run.env, window })));
}

/** Whether a formula is a "right now" one over these sheets: `true`, `false`, or `null` when it can't be told. */
export function isRightNow(ast, ctx) {
  const run = start(ast, { every: "day", ...ctx });
  if (run.fail) return null;
  const mode = modeFor(run.ast, run.env);
  return mode.fail ? null : mode.mode === "now";
}

/** The value a "right now" formula has over the rows as they stand, as `evaluate` answers; an error for any other. */
export function evaluateNow(ast, ctx) {
  const run = start(ast, { every: "day", ...ctx });
  if (run.fail) return run.fail;
  const mode = modeFor(run.ast, run.env);
  if (mode.fail) return mode.fail;
  if (mode.mode !== "now") return { value: null, status: "error", note: "it reads sheets with dates, so it is worked out from them and never kept" };
  return { ...inWindow(run.ast, { ...run.env, whole: true }), now: true };
}

/**
 * A metric note's `hold: last`: a current period with no rows reads as the newest earlier period in `periods` that has
 * a value, marked `held: true` with that period's `from`, so a daily score written once a day still reads between its
 * runs instead of going blank at midnight (Workhorse, 2026-12-09: Architecture score read nothing from 00:00 UTC until
 * the 8 AM ET scoring run). Only no data is held: an error, a hidden sheet or a real value is never replaced, and
 * nothing older than the periods read is reached.
 */
export function held(latest, periods) {
  if (latest?.status !== "no_data" || !Array.isArray(periods)) return latest;
  for (let at = periods.length - 1; at >= 0; at -= 1) {
    const period = periods[at];
    if (period?.status === "ok" && typeof period.value === "number" && Number.isFinite(period.value)) {
      return { value: period.value, status: "ok", held: true, from: period.from };
    }
  }
  return latest;
}
