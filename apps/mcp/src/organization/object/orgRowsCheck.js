/**
 * The positions, areas and area metrics tables checked against the notes they were copied from (SUPA-476, the brief at
 * `projects/tables-not-notes/about.md`; modelled on `projectRowsCheck.js`, SUPA-474). What the chart read keeps in
 * `orgTables.js` is set beside the chart worked out again from the notes now, row by row. It answers nobody: it counts
 * same and differ checks in `ws_org_parity`, and logs counts and column names only, never an id, a path or a word of a
 * note. Nothing reads the tables from here, so a failed or differing check changes no answer.
 *
 * A check is skipped while the tables are behind the notes (`stale`): the triggers mark that in the same statement as the
 * change, and the next chart read works the rows out again before this runs, so a skip is never a difference.
 */

import { hasTable } from "../../workspaceStore/hasTable.js";
import { stateOf } from "./orgTables.js";

/** How often one workspace object compares the tables with the notes. */
export const ORG_CHECK_EVERY_MS = 10 * 60_000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

const PARITY = "CREATE TABLE IF NOT EXISTS ws_org_parity (k TEXT PRIMARY KEY, v INTEGER NOT NULL) WITHOUT ROWID";

/** Columns compared per table, named as the tables name them. `row` counts a row one side has and the other lacks. */
const COLUMNS = {
  positions: ["path", "title", "kind", "actor", "parent", "handle", "ord", "slug"],
  areas: ["path", "position", "names"],
  metrics: ["metric"],
};

/** A value as the tables hold it: null for none, a number as a number, anything else as text. */
const norm = (value) => (value === null || value === undefined ? null : typeof value === "number" ? value : String(value));

/** The rows the tables hold now, keyed as the comparison matches them: `{positions, areas, metrics}` of Maps. */
export function orgRowsOfTables(sql) {
  const positions = new Map();
  // full-scan-ok: the whole chart is what is compared, and these tables hold nothing else.
  for (const row of all(sql.exec("SELECT id, path, title, kind, actor, parent, handle, ord, slug FROM ws_org_positions"))) positions.set(row.id, row);
  const areas = new Map();
  // full-scan-ok: as above.
  for (const row of all(sql.exec("SELECT n, area, path, position, names FROM ws_org_areas"))) areas.set(row.area, row);
  const metrics = new Map();
  // full-scan-ok: as above.
  for (const row of all(sql.exec("SELECT a.area AS area, m.n AS n, m.metric AS metric FROM ws_org_metrics m JOIN ws_org_areas a ON a.n = m.area"))) {
    metrics.set(JSON.stringify([row.area, row.n]), row);
  }
  return { positions, areas, metrics };
}

/**
 * The same rows as the notes give them now, worked out the way `orgTables.js` writes them, without writing: `built` is
 * `readSeats` (`chart.js`): `{seats, areasRoot, areaNotes}`.
 */
export function orgRowsOfNotes({ seats, areasRoot, areaNotes }) {
  const positions = new Map();
  const heldBy = new Map();
  for (const seat of seats) {
    for (const area of seat.areas) heldBy.set(area, seat.id);
    positions.set(seat.id, {
      path: seat.path,
      title: seat.title,
      kind: seat.kind,
      actor: seat.actor ?? null,
      parent: seat.parent ?? null,
      handle: seat.handle ?? null,
      ord: seat.order ?? null,
      slug: seat.aliases?.[0] ?? null,
    });
  }
  const areas = new Map();
  const metrics = new Map();
  for (const { area, position, metrics: listed } of areaNotes) {
    areas.set(area, {
      path: `${areasRoot}/${area}/about.md`,
      position: heldBy.get(area) ?? null,
      names: typeof position === "string" ? position : null,
    });
    // The same numbering `orgTables.js` writes: a metric that is not text is skipped, but still counts in its place.
    (Array.isArray(listed) ? listed : [listed]).forEach((metric, n) => {
      if (typeof metric === "string" && metric.trim() !== "") metrics.set(JSON.stringify([area, n]), { metric: metric.trim() });
    });
  }
  return { positions, areas, metrics };
}

/**
 * Compare two sets of rows: `{rows, differ, columns}` where `rows` is every row either side has, `differ` the rows that
 * differ in any column or are held by one side only, and `columns` how many rows differ in each column (`table.column`,
 * `table.row`). Column names and counts only.
 */
export function compareOrgRows(stored, fresh) {
  let rows = 0;
  let differ = 0;
  const columns = {};
  for (const table of Object.keys(COLUMNS)) {
    const kept = stored[table];
    const want = fresh[table];
    const keys = new Set([...kept.keys(), ...want.keys()]);
    for (const key of keys) {
      rows += 1;
      const had = kept.get(key);
      const should = want.get(key);
      if (had === undefined || should === undefined) {
        differ += 1;
        columns[`${table}.row`] = (columns[`${table}.row`] ?? 0) + 1;
        continue;
      }
      let rowDiffers = false;
      for (const column of COLUMNS[table]) {
        if (Object.is(norm(had[column]), norm(should[column]))) continue;
        rowDiffers = true;
        columns[`${table}.${column}`] = (columns[`${table}.${column}`] ?? 0) + 1;
      }
      if (rowDiffers) differ += 1;
    }
  }
  return { rows, differ, columns };
}

/** Count one comparison: `same` or `differ`, raised by one. */
function countOne(sql, same) {
  sql.exec(PARITY);
  const k = same ? "same" : "differ";
  sql.exec("INSERT INTO ws_org_parity (k, v) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET v = v + 1", k);
}

/** `{same, differ}`: how many checks of the org tables found no difference, and how many found one. */
export function orgParityOf(sql) {
  if (!hasTable(sql, "ws_org_parity")) return { same: 0, differ: 0 };
  const value = (k) => Number(all(sql.exec("SELECT v FROM ws_org_parity WHERE k = ?", k))[0]?.v ?? 0);
  return { same: value("same"), differ: value("differ") };
}

/** Per workspace object: the time the next check is due. A WeakMap, as `orgTables.js` keeps its state. */
const due = new WeakMap();

/**
 * One comparison of the org tables with the notes, if one is due. `build` answers `readSeats`'s result for this object;
 * `at` is the time now. Returns the comparison's `{rows, differ, columns}`, or null when nothing was compared. Never
 * throws into the chart read.
 */
export function orgRowsCheck(sql, build, at) {
  if (!hasTable(sql, "ws_org_state") || !hasTable(sql, "ws_org_positions")) return null;
  if (at < (due.get(sql) ?? 0)) return null;
  due.set(sql, at + ORG_CHECK_EVERY_MS);
  try {
    // Behind the notes: nothing to compare yet. The chart read works the rows out again before this is asked.
    if (Number(stateOf(sql).stale) !== 0) return null;
    const result = compareOrgRows(orgRowsOfTables(sql), orgRowsOfNotes(build()));
    countOne(sql, result.differ === 0);
    console.log(JSON.stringify({ event: "org_table_check", rows: result.rows, differ: result.differ, columns: result.columns }));
    return result;
  } catch (error) {
    console.log(JSON.stringify({ event: "org_table_check_failed", error: String(error?.message ?? error).slice(0, 200) }));
    return null;
  }
}
