/**
 * Active humans as totals alone (`data/usage-counts/active.csv`), so people and bots who can't open the owners-only
 * usage sheets can still read the company number. Worked out from the `activity.csv` rows the run already holds, so it
 * asks the control plane for nothing.
 *
 * One row per UTC day: the date, when it was read, and two totals over that day and the 6 before, as `Active humans` and
 * `Active humans (non-staff)` count them. Every day the run holds rows for is worked out again each run, so a missed
 * day is filled, a cut export or a failed run is put right by the next full one, and a corrected past row (a test
 * account dropped, a staff mark changed) is reconciled. A row whose counts haven't changed keeps its `read_at`, so an
 * unchanged run writes nothing. Never a person id, a channel or a flag: the sheet is read by the whole team, so
 * anything added here goes back for a privacy review.
 *
 * The sheet sits outside the usage folder, because everything in that folder must stay owners only. It is optional and
 * off until somebody makes it; removing it turns it off.
 */

import { mergeSynced } from "./keep.js";
import { readSheet, sheetRowAt, writeOver } from "./runParts.js";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 7;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export const COUNT_SHEET = Object.freeze({
  folder: "usage-counts",
  file: "active.csv",
  key: "day",
  date: "day",
  keepDays: 400,
  columns: Object.freeze([
    { name: "day", type: "date" },
    { name: "read_at", type: "date" },
    { name: "active", type: "number" },
    { name: "active_non_staff", type: "number" },
  ]),
});

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const readAt = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const dayMs = (day) => Date.parse(`${day}T00:00:00Z`);

/**
 * A row for every UTC day the run holds activity for (or the sheet already has) within its kept range: people active
 * on that day or any of the 6 before, everyone and non-staff (a person with `staff` 1 on any of those days is staff).
 * Future days are left out, as are days past the kept range.
 */
export function activeCountRows(activity, now, heldRows = []) {
  const today = dayOf(now);
  const cutoff = now - COUNT_SHEET.keepDays * DAY_MS;
  const inRange = (day) => typeof day === "string" && DAY_KEY.test(day) && day <= today && dayMs(day) >= cutoff;

  const activeByDay = new Map();
  const staffByDay = new Map();
  const days = new Set();
  for (const row of Array.isArray(activity) ? activity : []) {
    const day = String(row?.day ?? "").slice(0, 10);
    if (!inRange(day)) continue;
    days.add(day);
    if (String(row?.active ?? "") !== "1" || typeof row?.person !== "string" || row.person === "") continue;
    if (!activeByDay.has(day)) activeByDay.set(day, new Set());
    activeByDay.get(day).add(row.person);
    if (String(row?.staff ?? "") === "1") {
      if (!staffByDay.has(day)) staffByDay.set(day, new Set());
      staffByDay.get(day).add(row.person);
    }
  }
  for (const row of Array.isArray(heldRows) ? heldRows : []) {
    const day = String(row?.day ?? "").slice(0, 10);
    if (inRange(day)) days.add(day);
  }

  const rows = [];
  for (const day of [...days].sort()) {
    const everyone = new Set();
    const staff = new Set();
    const first = dayMs(day) - (WINDOW_DAYS - 1) * DAY_MS;
    for (let i = 0; i < WINDOW_DAYS; i += 1) {
      const at = dayOf(first + i * DAY_MS);
      for (const person of activeByDay.get(at) ?? []) everyone.add(person);
      for (const person of staffByDay.get(at) ?? []) staff.add(person);
    }
    let nonStaff = 0;
    for (const person of everyone) if (!staff.has(person)) nonStaff += 1;
    rows.push({ day, read_at: readAt(now), active: String(everyone.size), active_non_staff: String(nonStaff) });
  }
  return rows;
}

/**
 * Merges every day's totals into the sheet, if somebody made it. A row whose counts didn't change keeps the `read_at`
 * it was last written with, so an unchanged run leaves the sheet alone. Answers `{}`, `{refused}` when the sheet can't
 * take the rows, or `{result}` when the run stops there.
 */
export async function writeActiveCounts({ store, client, workspaceId, armedBy, reader, dataFolder, activity, now }) {
  const path = `${dataFolder}/${COUNT_SHEET.folder}/${COUNT_SHEET.file}`;
  const at = await sheetRowAt(client, reader, path, "");
  if (at.missing) return {};
  if (at.result) return at;
  const held = await readSheet(store, at.row.key, path);
  if (held.result) return held;
  const incoming = activeCountRows(activity, now, held.sheet.rows);
  const oldByDay = new Map((held.sheet.rows ?? []).map((row) => [String(row?.[COUNT_SHEET.key] ?? "").trim(), row]));
  for (const row of incoming) {
    const old = oldByDay.get(row.day);
    const kept = String(old?.read_at ?? "");
    if (old && kept !== "" && String(old?.active ?? "") === row.active && String(old?.active_non_staff ?? "") === row.active_non_staff) row.read_at = kept;
  }
  const merged = mergeSynced({ path, sheet: held.sheet.columns.length > 0 ? held.sheet : null, columns: COUNT_SHEET.columns, incoming, key: COUNT_SHEET.key, dateColumn: COUNT_SHEET.date, now, keepDays: COUNT_SHEET.keepDays });
  if (!merged.ok) return { refused: merged.refused };
  if (merged.text === held.text) return {};
  const wrote = await writeOver({ store, client, workspaceId, armedBy, path, key: at.row.key, current: held.current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "context usage" } });
  return wrote ?? {};
}
