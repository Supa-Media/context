/**
 * Tex's tool calls in the Context usage source: the live reading of the Tool failures area (Seyi, 2026-12-08: "wire
 * up the metric to have a realtime data source and not rely on you doing a routine"; shape agreed with Tex Worker,
 * the area's owner, in @supa t_15bm). Two sheets, both optional and owners only like every usage sheet:
 *
 *  - `tex-tool-calls.csv`: one row per tool call and one per failure, from the same turn log and failure rows
 *    `tex_dev tool_stats` counts (`apps/convex/functions/lib/adminFns/texToolCallRows.ts`). A call is `allowed` 1; a
 *    refusal tool_stats takes off the allowed calls is `allowed` -1; any other failure is `failed` 1. So over any
 *    window `sum(failed) / sum(allowed)` is tool_stats' `allowedFailed / allowedCalls`, and the metric reads it over
 *    `1 days`, a rolling 24 hours. 8 days kept, as calls.csv.
 *  - `tex-tool-calls-daily.csv`: one row per whole UTC day, its allowed calls, allowed failures and their share,
 *    written by the sync itself from the rows above: the daily snapshot, kept 400 days after the rows age out.
 *
 * Staging Tex runs on production Context as one staff test persona, and its runs push edges on purpose (Tex Worker,
 * 2026-12-09), so each row says `staging` 1 or 0 and the daily sheet keeps staging's share and the rate without it
 * beside the whole. The area's number still reads every row until Steve Jobs says to drop staging from it.
 *
 * Each run reads from two hours before the newest row the sheet holds (a turn is logged when it ends), so a run reads
 * a few hours, not days; rows merge by id, so reading a stretch twice changes nothing.
 */

import { dateMs } from "../../sheets/csv.js";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** A run reads back this far before the newest row it holds; an empty sheet reads a day and two hours. */
export const TOOLS_OVERLAP_MS = 2 * HOUR_MS;
export const TOOLS_FIRST_MS = DAY_MS + 2 * HOUR_MS;
export const TOOLS_KEEP_DAYS = 8;

/** A tool's name as Tex's fixed list says it (`write`, `search_web`); anything else is not written. */
const TOOL_NAME = /^[a-z][a-z0-9_]{0,47}$/;
/** A row's id: a turn's id and the call's place in it, or a failure row's id. */
const ROW_ID = /^[A-Za-z0-9_]{1,64}(:\d{1,4})?$/;

export const TOOL_SHEETS = Object.freeze({
  toolCalls: {
    file: "tex-tool-calls.csv",
    key: "id",
    date: "at",
    keepDays: TOOLS_KEEP_DAYS,
    optional: true,
    rows: "Tex's tool calls",
    columns: [
      { name: "id", type: "text" },
      { name: "at", type: "date" },
      { name: "tool", type: "text" },
      { name: "allowed", type: "number" },
      { name: "failed", type: "number" },
      { name: "staging", type: "number" },
    ],
    // Added 2026-12-09: a sheet made before it gains the column, empty on its older rows.
    added: ["staging"],
  },
  toolDays: {
    file: "tex-tool-calls-daily.csv",
    key: "day",
    date: "day",
    keepDays: 400,
    optional: true,
    rows: "the daily tool-failure snapshot",
    columns: [
      { name: "day", type: "date" },
      { name: "allowed_calls", type: "number" },
      { name: "allowed_failed", type: "number" },
      { name: "failure_rate", type: "number" },
      { name: "staging_allowed_calls", type: "number" },
      { name: "staging_allowed_failed", type: "number" },
      { name: "production_failure_rate", type: "number" },
    ],
    added: ["staging_allowed_calls", "staging_allowed_failed", "production_failure_rate"],
  },
});

/** Where this run reads Tex's tool calls from: two hours before the newest row held, never past what the sheet keeps. */
export function toolsSinceOf(heldRows, now) {
  let newest = Number.NEGATIVE_INFINITY;
  for (const row of heldRows ?? []) {
    const at = dateMs(row?.at);
    if (Number.isFinite(at) && at > newest) newest = at;
  }
  const since = Number.isFinite(newest) ? newest - TOOLS_OVERLAP_MS : now - TOOLS_FIRST_MS;
  return Math.max(since, now - TOOLS_KEEP_DAYS * DAY_MS);
}

// To the millisecond, as the turn log keeps it, so a row near a window's edge falls on the side tool_stats puts it.
const instant = (ms) => new Date(ms).toISOString();
const signed = (value) => (value === 1 || value === -1 ? String(value) : "0");

/** The export's tool rows as the sheet writes them; a row that is not one is not written. */
export function toolCallRows(exported) {
  const rows = [];
  for (const row of Array.isArray(exported) ? exported : []) {
    if (!Number.isFinite(row?.at) || typeof row.id !== "string" || !ROW_ID.test(row.id) || typeof row.tool !== "string" || !TOOL_NAME.test(row.tool)) continue;
    rows.push({ id: row.id, at: instant(row.at), tool: row.tool, allowed: signed(row.allowed), failed: row.failed === 1 ? "1" : "0", staging: row.staging === 1 ? "1" : "0" });
  }
  return rows;
}

/**
 * The daily snapshot from the rows the sheet holds and this run's: one row per UTC day the rows cover whole. Today is
 * not over, and the oldest day in the rows may have begun before them (the first read, or the day aging out), so
 * neither is written; a day already written stays as it was once its rows age out.
 */
export function toolDayRows(heldRows, incoming, now) {
  const byId = new Map();
  for (const row of [...(heldRows ?? []), ...(incoming ?? [])]) if (typeof row?.id === "string" && row.id !== "") byId.set(row.id, row);
  const days = new Map();
  for (const row of byId.values()) {
    const at = dateMs(row.at);
    if (!Number.isFinite(at)) continue;
    const day = new Date(at).toISOString().slice(0, 10);
    const totals = days.get(day) ?? { allowed: 0, failed: 0, stagingAllowed: 0, stagingFailed: 0 };
    totals.allowed += Number(row.allowed) || 0;
    totals.failed += Number(row.failed) || 0;
    if (String(row.staging) === "1") {
      totals.stagingAllowed += Number(row.allowed) || 0;
      totals.stagingFailed += Number(row.failed) || 0;
    }
    days.set(day, totals);
  }
  const today = new Date(now).toISOString().slice(0, 10);
  const oldest = [...days.keys()].sort()[0];
  const out = [];
  for (const [day, totals] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (day === today || day === oldest) continue;
    const rateOf = (failed, allowed) => (allowed > 0 ? String(Math.round((failed / allowed) * 10_000) / 10_000) : "");
    out.push({
      day,
      allowed_calls: String(totals.allowed),
      allowed_failed: String(totals.failed),
      failure_rate: rateOf(totals.failed, totals.allowed),
      staging_allowed_calls: String(totals.stagingAllowed),
      staging_allowed_failed: String(totals.stagingFailed),
      production_failure_rate: rateOf(totals.failed - totals.stagingFailed, totals.allowed - totals.stagingAllowed),
    });
  }
  return out;
}
