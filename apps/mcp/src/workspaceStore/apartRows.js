/**
 * Rows this object and the control plane had at different paths while the control plane kept a copy, and paths two rows
 * share (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Keeping a push in step with the object").
 *
 * One record a row: `path`, where the control plane had it. No row is put on record since 2027-01-01, and no answer
 * changes one: the control plane keeps no copy, and this object alone says where a row is. One made before that still
 * reads its row by the narrower of the two places, as it did, so nothing opened by itself the day the copy went.
 * `stopped` marks those that never narrowed anything; on a folder, it says where the folder was when such a row's other
 * place was written down, so a folder renamed here since still closes what it closed (`folderMoves`).
 *
 * Pure over a `sql` with the Durable Object's shape, as `rows.js` is.
 */

import { hasTable } from "./hasTable.js";

const SCHEMA = `CREATE TABLE IF NOT EXISTS ws_apart (id TEXT PRIMARY KEY, path TEXT NOT NULL, here TEXT NOT NULL, stopped INTEGER NOT NULL, at INTEGER NOT NULL)`;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const within = (path, folder) => path.startsWith(`${folder}/`);
const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
/** `path` after `from` moved to `to`. */
const carried = (path, from, to) => (under(path, from) ? `${to}${path.slice(from.length)}` : path);
const keyOf = (kind, path) => `${kind}:${path}`;

/** The name what is at `path` in the trash was trashed from, or null for a path outside it. */
export const trashedName = (path) => /^\.context\/trash\/[^/]+\/(.+)$/.exec(path)?.[1] ?? null;

/**
 * The folder `id` is about to go from `from`: while a row on record still counts, where the folder was is written down
 * once, for that row's other place may be in it. Inside the move's transaction, before its rows change.
 */
export function folderMoves(sql, { id, from, to, now }) {
  // full-scan-ok: a few records from before the copy stopped, and none as a rule.
  if (!hasTable(sql, "ws_apart") || all(sql.exec("SELECT 1 AS one FROM ws_apart WHERE stopped = 0 LIMIT 1")).length === 0) return;
  // full-scan-ok: a few records from before the copy stopped, and none as a rule.
  const folders = all(sql.exec("SELECT a.path, r.path AS live FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id AND r.gone = 0 AND r.kind = 'folder' WHERE r.path <> a.path"));
  const over = folders.filter((row) => within(from, row.live)).sort((a, b) => b.live.length - a.live.length)[0];
  const there = over === undefined ? from : carried(from, over.live, over.path);
  sql.exec("INSERT INTO ws_apart (id, path, here, stopped, at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(id) DO NOTHING", id, there, to, now);
}

export function apartRows(sql) {
  sql.exec(SCHEMA);
  return {
    /** How many records still count, for `ws.state`: at none everywhere, they can go. */
    // full-scan-ok: a few records from before the copy stopped, and none as a rule.
    count: () => Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id WHERE a.stopped = 0 AND (r.gone = 0 OR r.kind = 'folder')"))[0]?.n ?? 0),

    /** Where the control plane had the folders gone here alone: `[{token, there}]`. */
    gone: () =>
      // full-scan-ok: a few records from before the copy stopped, and none as a rule.
      all(sql.exec("SELECT a.path AS there, COALESCE(r.note_id, r.id) AS token FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id AND r.gone = 1 AND r.kind = 'folder' WHERE a.stopped = 0")),

    /**
     * The rows on record: `[{token, kind, live, there, twin}]`. `there`: the control plane's path, as it named it;
     * `twin`: the same place as this object names it, for its own rules.
     */
    held() {
      const rows = all(
        // full-scan-ok: a few records from before the copy stopped, and none as a rule.
        sql.exec("SELECT a.id, a.path, r.path AS live, r.kind, a.stopped, COALESCE(r.note_id, r.id) AS token FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id AND r.gone = 0"),
      );
      const folders = rows.filter((row) => row.kind === "folder");
      const twinOf = (row) => {
        const over = folders.filter((other) => other.id !== row.id && row.path.startsWith(`${other.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
        return over === undefined ? row.path : carried(row.path, over.path, over.live);
      };
      return rows.filter((row) => Number(row.stopped) === 0).map((row) => ({ token: row.token, kind: row.kind, live: row.live, there: row.path, twin: twinOf(row) }));
    },
  };
}

const TEAM = { base: "team", grantees: [] };
const PRIVATE = { base: "private", grantees: [] };
const plain = (row, base) => row?.base === base && row.grantees.length === 0;

/**
 * The folders of `rows` at or under one in two places (`apart`), each at the other place too: `[{path, row}]`. One this
 * object has there (`pathOf`) is where the control plane has it, by its name for the place and by this object's. One the
 * control plane has there, by the name it sent (`sentOf`) or as just found, is at this object's place, which may have
 * another row for it, or none.
 */
function foldersElsewhere(rows, apart, pathOf = (row) => row.path, sentOf = (row) => row.sentAt ?? row.path) {
  const folders = rows.filter((row) => row.kind === "folder");
  const parted = apart.filter((row) => row.kind === "folder");
  const theirs = parted.flatMap(({ live, there, twin }) =>
    folders.filter((row) => under(pathOf(row), live)).flatMap((row) => [...new Set([there, twin])].map((root) => ({ path: carried(pathOf(row), live, root), row }))));
  const known = [...theirs, ...folders.map((row) => ({ path: sentOf(row), row }))];
  return [...theirs, ...parted.filter(({ live, there }) => live !== there).flatMap(({ live, there }) =>
    known.filter(({ path }) => within(path, there)).map(({ path, row }) => ({ path: carried(path, there, live), row })))];
}

/**
 * The judged rows (`accessRows.js`) with every path read by the narrowest of what stands there: two rows at one path,
 * one of them (`shared`: `[{kind, path}]`) perhaps read by its folder; and a row in two places (`apart`) with no setting
 * of its own, read by the folder it has in each: what another row's setting says at the control plane's place is not the
 * folder's. A folder in two places has the settings on it, and on the folders under
 * it, at the control plane's place too, for what else is there. Two readings are the team's where both are, for members
 * alone, and private otherwise: a list on one of them is not the other's.
 *
 * What the control plane has at a path it reads by its own folders. So a row on record is read by the nearest of those
 * too, by the names the set gave them (`sentAt`) and by where it has them since: this object may have the folder at
 * another name, or, once emptied here, not at all (`gone`: `[{token, there}]`).
 */
export function settledRows(rows, { apart = [], shared = [], gone = [] } = {}) {
  const at = new Map();
  const narrowest = (a, b) => (a === b ? a : a?.base === "team" && b?.base === "team" ? TEAM : PRIVATE);
  for (const row of rows) {
    const key = keyOf(row.kind, row.path);
    const held = at.get(key);
    at.set(key, held === undefined ? row : { ...held, ...narrowest(held, row) });
  }
  if (apart.length === 0 && shared.length === 0) return at.size === rows.length ? rows : [...at.values()];
  const above = (path) => {
    for (let folder = parentOf(path); folder !== ""; folder = parentOf(folder)) if (at.has(keyOf("folder", folder))) return at.get(keyOf("folder", folder));
    const name = trashedName(path);
    return name === null ? null : above(name);
  };
  const reads = (kind, path) => at.get(keyOf(kind, path)) ?? above(path);
  /** What is at `path` read by `other` too. Only ever takes access away, so the passes below end. */
  const narrow = (kind, path, other) => {
    const now = reads(kind, path);
    if (now === other || now === null || plain(now, "private")) return false;
    const next = narrowest(now, other);
    if (plain(now, next.base)) return false;
    at.set(keyOf(kind, path), { noteId: "", ...(at.get(keyOf(kind, path)) ?? {}), path, kind, ...next });
    return true;
  };
  const sent = new Set(at.keys());
  const own = new Set(rows.map((row) => keyOf(row.kind, row.noteId)));
  const placed = apart.filter((row) => !own.has(keyOf(row.kind, row.token)));
  const emptied = new Map(gone.map((row) => [row.token, row.there]));
  const elsewhere = foldersElsewhere([...rows, ...rows.filter((row) => row.kind === "folder" && emptied.has(row.noteId)).map((row) => ({ ...row, sentAt: emptied.get(row.noteId) }))], apart);
  const theres = new Map([...gone.map((row) => [keyOf("folder", row.token), row.there]), ...apart.map((row) => [keyOf(row.kind, row.token), row.there])]);
  const byName = (nameOf) => {
    const names = new Map();
    for (const row of rows) if (row.kind === "folder") names.set(nameOf(row), names.has(nameOf(row)) ? { ...row, ...narrowest(names.get(nameOf(row)), row) } : row);
    return (path) => {
      for (let folder = parentOf(path); folder !== ""; folder = parentOf(folder)) if (names.has(folder)) return names.get(folder);
      return null;
    };
  };
  const theirs = [byName((row) => row.sentAt ?? row.path), byName((row) => theres.get(keyOf(row.kind, row.noteId)) ?? row.path)];
  /** A path given a reading here has no setting of its own, so a folder above that is closed since closes it too. */
  const follow = (kind, path) => !sent.has(keyOf(kind, path)) && narrow(kind, path, above(path));
  for (let changed = true; changed; ) {
    changed = false;
    for (const { kind, path } of shared) changed = narrow(kind, path, above(path)) || changed;
    for (const { kind, live, twin } of placed) changed = [narrow(kind, live, reads(kind, twin)), narrow(kind, live, above(twin)), follow(kind, live)].some(Boolean) || changed;
    for (const { kind, live, there } of placed) for (const over of theirs) changed = narrow(kind, live, over(there)) || changed;
    for (const { path, row } of elsewhere) changed = [narrow("folder", path, row), follow("folder", path)].some(Boolean) || changed;
  }
  return [...at.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
