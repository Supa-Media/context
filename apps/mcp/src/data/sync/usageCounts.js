/**
 * Active humans as totals alone (`data/usage-counts/active.csv`), so people and bots who can't open the owners-only
 * usage sheets can still read the company number. Worked out from the `activity.csv` rows the run already holds, so it
 * asks the control plane for nothing.
 *
 * One row per UTC day: the date, when it was read, and two totals over that day and the 6 before, as `Active humans` and
 * `Active humans (non-staff)` count them. Never a person id, a channel or a flag: the sheet is read by the whole team,
 * so anything added here goes back for a privacy review.
 *
 * The sheet sits outside the usage folder, because everything in that folder must stay owners only. It is optional and
 * off until somebody makes it; removing it turns it off.
 */

import { mergeSynced } from "./keep.js";
import { readSheet, sheetRowAt, writeOver } from "./runParts.js";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 7;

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

/** Today's row from activity rows: people active on any of the last 7 UTC days, everyone and non-staff. */
export function activeCountRows(activity, now) {
  const today = dayOf(now);
  const from = dayOf(now - (WINDOW_DAYS - 1) * DAY_MS);
  const everyone = new Set();
  const outside = new Set();
  for (const row of activity) {
    if (String(row?.active ?? "") !== "1" || !row.person || !(row.day >= from && row.day <= today)) continue;
    everyone.add(row.person);
    if (String(row.staff ?? "") === "0") outside.add(row.person);
  }
  return [{ day: today, read_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"), active: String(everyone.size), active_non_staff: String(outside.size) }];
}

/**
 * Merges today's totals into the sheet, if somebody made it. Answers `{}`, `{refused}` when the sheet can't take the
 * row, or `{result}` when the run stops there.
 */
export async function writeActiveCounts({ store, client, workspaceId, armedBy, reader, dataFolder, activity, now }) {
  const path = `${dataFolder}/${COUNT_SHEET.folder}/${COUNT_SHEET.file}`;
  const at = await sheetRowAt(client, reader, path, "");
  if (at.missing) return {};
  if (at.result) return at;
  const held = await readSheet(store, at.row.key, path);
  if (held.result) return held;
  const merged = mergeSynced({ path, sheet: held.sheet.columns.length > 0 ? held.sheet : null, columns: COUNT_SHEET.columns, incoming: activeCountRows(activity, now), key: COUNT_SHEET.key, dateColumn: COUNT_SHEET.date, now, keepDays: COUNT_SHEET.keepDays });
  if (!merged.ok) return { refused: merged.refused };
  if (merged.text === held.text) return {};
  const wrote = await writeOver({ store, client, workspaceId, armedBy, path, key: at.row.key, current: held.current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "context usage" } });
  return wrote ?? {};
}
