/**
 * The org chart as tables, copied from its notes (Dev2, 2026-12-26: "lets have the table, but make sure that editing the
 * note also edits the table atomically"; `docs/decisions/identity-and-access/org-chart-is-the-notes.md`). The notes stay
 * the source of truth: every row here is worked out from them again, and dropping the tables loses nothing.
 *
 * - `ws_org_positions`: a row a position. `ws_org_areas`: a row an area, with the seat it belongs to and, in `names`, its
 *   own `position:` as the note says it. `ws_org_metrics`: a row for each metric an area lists.
 * - `ws_org_unread`: the page of an area whose front matter the object could not read (it is sealed, or too long). A
 *   reader opens those itself.
 * - `ws_org_notes`: the storage key of every note the chart was read from.
 * - `ws_org_state`: whether a note changed since (`stale`), and which build the rows are (`version`).
 *
 * **They can't fall behind unseen.** Triggers on the notes' rows and on their stored text set `stale` in the same
 * statement as the change, whatever code made it: a save, a move, a delete, a restore, a whole tree pushed again. The
 * mark and the change land together or not at all. A save then works the rows out again before it ends (`orgSaved`), and
 * a read that finds the mark does so first, so nobody is answered from an older chart. That is what the snapshot removed
 * on 2026-12-20 did not do: it was written only by some savers, and kept a position with the bot that had left it.
 */
import { hasTable } from "../../workspaceStore/hasTable.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

const TABLES = [
  "CREATE TABLE IF NOT EXISTS ws_org_state (id INTEGER PRIMARY KEY CHECK (id = 1), stale INTEGER NOT NULL, version INTEGER NOT NULL, areas TEXT NOT NULL)",
  "INSERT OR IGNORE INTO ws_org_state (id, stale, version, areas) VALUES (1, 1, 0, 'areas')",
  "CREATE TABLE IF NOT EXISTS ws_org_notes (key TEXT PRIMARY KEY) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS ws_org_positions (id TEXT PRIMARY KEY, path TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT, parent TEXT, handle TEXT, ord REAL, slug TEXT)",
  "CREATE TABLE IF NOT EXISTS ws_org_areas (n INTEGER PRIMARY KEY, area TEXT NOT NULL, path TEXT NOT NULL, position TEXT, names TEXT)",
  "CREATE TABLE IF NOT EXISTS ws_org_metrics (area INTEGER NOT NULL, n INTEGER NOT NULL, metric TEXT NOT NULL, PRIMARY KEY (area, n)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS ws_org_unread (path TEXT PRIMARY KEY) WITHOUT ROWID",
];

const MARK = "UPDATE ws_org_state SET stale = 1 WHERE id = 1 AND stale = 0";

/** Whether a row the chart is read from, as SQL over a trigger's `row`: a position, an area, a bot's card, or a folder with a job. */
const read = (row) => `(
  (${row}.kind = 'file' AND (
    (${row}.path >= 'organization/positions/' AND ${row}.path < 'organization/positions0' AND (substr(${row}.path, -9) = '/about.md' OR instr(substr(${row}.path, 24), '/') = 0))
    OR (substr(${row}.path, -9) = '/about.md' AND (
      substr(${row}.path, 1, 5) = 'bots/'
      OR EXISTS (SELECT 1 FROM ws_org_state WHERE substr(${row}.path, 1, length(areas) + 1) = areas || '/')))))
  OR (${row}.kind = 'folder' AND (${row}.role IS NOT NULL OR instr(${row}.path, '/') = 0)))`;
const held = (key) => `EXISTS (SELECT 1 FROM ws_org_notes WHERE key = ${key})`;
const changed = ["path", "gone", "kind", "role", "note_id", "storage_key"];

const TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS ws_org_row_added AFTER INSERT ON ws_rows WHEN NEW.gone = 0 AND ${read("NEW")} BEGIN ${MARK}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_org_row_changed AFTER UPDATE OF ${changed.join(", ")} ON ws_rows
    WHEN (${changed.map((column) => `OLD.${column} IS NOT NEW.${column}`).join(" OR ")}) AND ((OLD.gone = 0 AND ${read("OLD")}) OR (NEW.gone = 0 AND ${read("NEW")}))
    BEGIN ${MARK}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_org_text_added AFTER INSERT ON objects WHEN ${held("NEW.key")} BEGIN ${MARK}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_org_text_changed AFTER UPDATE OF etag, uploaded ON objects WHEN ${held("NEW.key")} BEGIN ${MARK}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_org_text_gone AFTER DELETE ON objects WHEN ${held("OLD.key")} BEGIN ${MARK}; END`,
];

/** Each object's seats as last read here, with the build they are. The first read after an object starts builds again, so a new version of the code never answers from rows an older one wrote. */
const kept = new WeakMap();

/** Make the tables and their triggers, once an object. False where the notes' own tables aren't here. */
export function prepareOrgTables(sql) {
  if (kept.has(sql)) return true;
  if (!hasTable(sql, "ws_rows") || !hasTable(sql, "objects")) return false;
  for (const statement of [...TABLES, ...TRIGGERS]) sql.exec(statement);
  // Made without `names` where the tables are older. Every row is written again before it is read, so none is missing it.
  if (!all(sql.exec("SELECT name FROM pragma_table_info('ws_org_areas')")).some(({ name }) => name === "names")) sql.exec("ALTER TABLE ws_org_areas ADD COLUMN names TEXT");
  kept.set(sql, null);
  return true;
}

/** Every row was replaced at once with no trigger to see one leave (`rows.js`): the chart is worked out again. */
export function orgRowsReplaced(sql) {
  if (hasTable(sql, "ws_org_state")) sql.exec(MARK);
}

export const stateOf = (sql) => all(sql.exec("SELECT stale, version FROM ws_org_state WHERE id = 1"))[0] ?? { stale: 1, version: 0 };

/**
 * The seats, from the rows while they are current, or worked out by `build` and written first.
 * @param {{exec: Function}} sql
 * @param {() => {seats: object[], areasRoot: string, areaNotes: {area: string, metrics: unknown}[], unread: string[], keys: string[]}} build
 */
export function orgSeats(sql, build) {
  const { stale, version } = stateOf(sql);
  const last = kept.get(sql);
  if (Number(stale) === 0 && last) {
    if (last.version !== Number(version)) kept.set(sql, { version: Number(version), seats: seatsFromTables(sql) });
    return kept.get(sql).seats;
  }
  const built = build();
  write(sql, built, Number(version) + 1);
  kept.set(sql, { version: Number(version) + 1, seats: built.seats });
  return built.seats;
}

/** Whether the notes changed since the rows were written: what a save asks before it ends. */
export const orgStale = (sql) => kept.has(sql) && Number(stateOf(sql).stale) === 1;

function write(sql, { seats, areasRoot, areaNotes, unread, keys }, version) {
  for (const table of ["ws_org_positions", "ws_org_areas", "ws_org_metrics", "ws_org_unread", "ws_org_notes"]) sql.exec(`DELETE FROM ${table}`);
  for (const key of new Set(keys)) sql.exec("INSERT INTO ws_org_notes (key) VALUES (?)", key);
  const heldBy = new Map();
  for (const seat of seats) {
    for (const area of seat.areas) heldBy.set(area, seat.id);
    sql.exec(
      "INSERT INTO ws_org_positions (id, path, title, kind, actor, parent, handle, ord, slug) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      seat.id, seat.path, seat.title, seat.kind, seat.actor ?? null, seat.parent ?? null, seat.handle ?? null, seat.order ?? null, seat.aliases?.[0] ?? null,
    );
  }
  for (const path of unread) sql.exec("INSERT INTO ws_org_unread (path) VALUES (?)", path);
  areaNotes.forEach(({ area, position, metrics }, at) => {
    sql.exec("INSERT INTO ws_org_areas (n, area, path, position, names) VALUES (?, ?, ?, ?, ?)", at, area, `${areasRoot}/${area}/about.md`, heldBy.get(area) ?? null, typeof position === "string" ? position : null);
    (Array.isArray(metrics) ? metrics : [metrics]).forEach((metric, n) => {
      if (typeof metric === "string" && metric.trim() !== "") sql.exec("INSERT INTO ws_org_metrics (area, n, metric) VALUES (?, ?, ?)", at, n, metric.trim());
    });
  });
  // Last, so rows cut short by a throw are still marked.
  sql.exec("UPDATE ws_org_state SET stale = 0, version = ?, areas = ? WHERE id = 1", version, areasRoot);
}

/** The rows as `positionsFromNotes` answers them. */
export function seatsFromTables(sql) {
  // full-scan-ok: the whole chart is what is asked for, and these tables hold nothing else.
  const seats = all(sql.exec("SELECT id, path, title, kind, actor, parent, handle, ord, slug FROM ws_org_positions")).map((row) => ({
    id: row.id, title: row.title, kind: row.kind, actor: row.actor, parent: row.parent, areas: [], metrics: [], path: row.path,
    ...(row.handle === null ? {} : { handle: row.handle }),
    ...(row.ord === null ? {} : { order: Number(row.ord) }),
    ...(row.slug === null ? {} : { aliases: [row.slug] }),
  }));
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  // full-scan-ok: as above.
  for (const { area, position } of all(sql.exec("SELECT area, position FROM ws_org_areas ORDER BY n"))) byId.get(position)?.areas.push(area);
  // full-scan-ok: as above.
  for (const { position, metric } of all(sql.exec("SELECT a.position, m.metric FROM ws_org_metrics m JOIN ws_org_areas a ON a.n = m.area ORDER BY m.area, m.n"))) {
    const seat = byId.get(position);
    if (seat && !seat.metrics.includes(metric)) seat.metrics.push(metric);
  }
  return seats.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The areas one reader may see, from the rows: `{areas: [{area, path, position, metrics}], unread: [path]}`. `position` is
 * what the note says, never the seat this object made of it: that seat can be one the reader may not see, and which
 * position a name means is worked out among theirs alone. `sees` is asked about every page now; no row says who may see it. Call it on rows brought up to date (`orgSeats`).
 */
export function areasFromTables(sql, sees) {
  // full-scan-ok: every area is what is asked for, and these tables hold nothing else.
  const areas = all(sql.exec("SELECT n, area, path, names AS position FROM ws_org_areas ORDER BY n")).filter(({ path }) => sees(path)).map((row) => ({ ...row, metrics: [] }));
  const byRow = new Map(areas.map((area) => [area.n, area]));
  // full-scan-ok: as above.
  for (const { area, metric } of all(sql.exec("SELECT area, metric FROM ws_org_metrics ORDER BY area, n"))) byRow.get(area)?.metrics.push(metric);
  // full-scan-ok: as above.
  const unread = all(sql.exec("SELECT path FROM ws_org_unread ORDER BY path")).map(({ path }) => path).filter((path) => sees(path));
  return { areas: areas.map(({ n: _n, ...area }) => area), unread };
}
