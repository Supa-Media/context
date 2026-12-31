/**
 * Every move in this workspace, in order, so a link can be followed to the note it was written for
 * (`docs/decisions/storage-and-credentials/moved-note-links.md`, SUPA-378; read by `moves/linkReplay.js`).
 *
 * One row per change of place, however many notes it carried: `ws_move_log` `(seq, src, dst, lost)`, `dst` NULL for a
 * note erased or made an old copy. A number is never used twice. The log only has to reach back to the oldest link not
 * yet followed, so it is emptied whole when nothing waits (`linkSweep.js`), and `base` is the number it was emptied at.
 *
 * A change that cannot be written down in order is a **lost** row: what it touched can no longer be told, so the links
 * that would be read through it are left alone. A lost row never stops the change itself.
 *
 * Written by whoever changes a place: `logMove` from the object's own moves (`treeOps.js`), and `watchPush` and
 * `watchSnapshot` around the rows the control plane sends (`serve.js`), which say where a row is and never how it got
 * there. Only while `CONTEXT_MOVE_LOG` is `on` and the workspace's notes live here; anything else drops the tables,
 * which hold nothing a person wrote.
 */

import { OLD_COPIES, TRASH, under } from "../moves/linkReplay.js";
import { ruleVisAtRows } from "../moves/ruleHistory.js";
import { effectiveVisibility, narrowerVisibility, visibilityOf } from "../privacy/engine.js";
import { hasTable } from "./hasTable.js";
import { parsedRules } from "./parsedRules.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

const TABLES = [
  "CREATE TABLE IF NOT EXISTS ws_move_log (seq INTEGER PRIMARY KEY, src TEXT NOT NULL, dst TEXT, lost INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, vis TEXT, rv INTEGER, vis_map TEXT, legacy INTEGER NOT NULL DEFAULT 0)",
  // Where a row goes that the log itself would not take: the same shape, always lost.
  "CREATE TABLE IF NOT EXISTS ws_move_lost (seq INTEGER PRIMARY KEY, src TEXT NOT NULL, dst TEXT, at INTEGER NOT NULL)",
  // The rows the log has emptied: kept only so a repair can tell a move the log held and emptied from one made before
  // the log began, without comparing two clocks. Dropped with the log when the switch is off.
  "CREATE TABLE IF NOT EXISTS ws_move_old (seq INTEGER PRIMARY KEY, src TEXT NOT NULL, dst TEXT, lost INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, vis TEXT, rv INTEGER, vis_map TEXT, legacy INTEGER NOT NULL DEFAULT 0)",
  // Asked by the place a link's note stands at now, so a move since its number is a lookup and not a read of the log.
  "CREATE INDEX IF NOT EXISTS ws_move_log_src ON ws_move_log (src)",
  "CREATE INDEX IF NOT EXISTS ws_move_log_dst ON ws_move_log (dst)",
  "CREATE INDEX IF NOT EXISTS ws_move_lost_src ON ws_move_lost (src)",
  "CREATE INDEX IF NOT EXISTS ws_move_lost_dst ON ws_move_lost (dst)",
  "CREATE INDEX IF NOT EXISTS ws_move_old_src ON ws_move_old (src)",
  "CREATE INDEX IF NOT EXISTS ws_move_old_dst ON ws_move_old (dst)",
  "CREATE INDEX IF NOT EXISTS ws_move_old_at ON ws_move_old (at)",
  "CREATE TABLE IF NOT EXISTS ws_move_state (name TEXT PRIMARY KEY, value INTEGER NOT NULL)",
  // One note's links (`linkNumbers.js`): the number they were written at, whether they are left alone, and a version.
  "CREATE TABLE IF NOT EXISTS ws_link_notes (key TEXT PRIMARY KEY, saved INTEGER NOT NULL, flag INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL)",
  // The links that differ from their note's: written at another number, left alone, or last seen in the trash (`pin`).
  "CREATE TABLE IF NOT EXISTS ws_link_state (key TEXT NOT NULL, link TEXT NOT NULL, since INTEGER, mark INTEGER NOT NULL DEFAULT 0, pin TEXT, PRIMARY KEY (key, link)) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS ws_link_state_pin ON ws_link_state (pin) WHERE pin IS NOT NULL",
  // Move rows written before their final rules arrived (a rows push whose rules follow): refreshed by seq, never history.
  // `expect_rv` is the member-rules version the push said its companion rules carry; a rules push at another version
  // never settles them.
  "CREATE TABLE IF NOT EXISTS ws_move_dirty (seq INTEGER PRIMARY KEY, expect_rv INTEGER)",
  // Visibility rule changes in order: a target made private (or opened) by rules between moves is judged at the note's
  // own move (rule 8).
  "CREATE TABLE IF NOT EXISTS ws_rule_vis (kind TEXT NOT NULL, path TEXT NOT NULL, rv INTEGER NOT NULL, vis TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (kind, path, rv)) WITHOUT ROWID",
];
const NAMES = ["ws_move_log", "ws_move_lost", "ws_move_old", "ws_move_state", "ws_link_notes", "ws_link_state", "ws_move_dirty", "ws_rule_vis"];

export const moveLogKept = (sql) => typeof sql?.exec === "function" && hasTable(sql, "ws_move_state");

const say = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));

/** A row's text key, as SQL over a row called `r` (`facts.js` finds a note's text the same way). */
export const ROW_KEY = "COALESCE(r.storage_key, CASE WHEN r.note_id IS NULL THEN NULL ELSE 'notes/' || r.note_id || '.md' END)";
/** The live notes at or under a path, as SQL over `r`, taking the path three times. */
export const LIVE_NOTES_AT = "r.gone = 0 AND r.kind = 'file' AND r.path LIKE '%.md' AND (r.path = ? OR (r.path >= ? || '/' AND r.path < ? || '0'))";

export const stateOf = (sql, name) => Number(all(sql.exec("SELECT value FROM ws_move_state WHERE name = ?", name))[0]?.value ?? 0);
export const setState = (sql, name, value) =>
  sql.exec("INSERT INTO ws_move_state (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, value);
export const bumpState = (sql, name) => {
  const next = stateOf(sql, name) + 1;
  setState(sql, name, next);
  return next;
};

function wireRows(found) {
  return found.map((row) => {
    const base = { seq: Number(row.seq), from: row.src, to: row.dst ?? null, lost: Number(row.lost) === 1 };
    // A row written before move-row visibility existed has neither `vis` nor `visMap`, so callers keep treating it as
    // legacy instead of a new object's explicit unknown visibility after the columns were added.
    if (Number(row.legacy) === 1) return base;
    let visMap = null;
    if (typeof row.vis_map === "string") {
      try { visMap = JSON.parse(row.vis_map); } catch { visMap = null; }
    }
    return { ...base, vis: row.vis ?? null, rv: row.rv === null || row.rv === undefined ? null : Number(row.rv), visMap };
  });
}

/** Every row of the log past `since`, oldest first, as `moveReplay` takes them. */
export function rowsPast(sql, since, limit = -1) {
  const found = all(
    sql.exec(
      `SELECT seq, src, dst, lost, vis, rv, vis_map, legacy FROM ws_move_log WHERE seq > ?
       UNION ALL SELECT seq, src, dst, 1 AS lost, NULL AS vis, NULL AS rv, NULL AS vis_map, 0 AS legacy FROM ws_move_lost WHERE seq > ? ORDER BY seq LIMIT ?`,
      since, since, limit,
    ),
  );
  return wireRows(found);
}

/** Rows one `waiting({of})` page may return for the note and its link targets. */
export const LINEAGE_ROWS = 500;

/** `path` and every folder above it, nearest first. */
function lineagePrefixes(path) {
  const prefixes = [];
  for (let at = path; at !== ""; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) prefixes.push(at);
  return prefixes;
}

/**
 * The retained rows that carried the note at each path in `paths` (or a folder it moved in or out of), walking the
 * log and the emptied history backward and forward from them. Bounded to `limit` rows; `cut` says when the walk was
 * stopped, so a caller never mistakes a shortened history for the whole one.
 */
export function rowsLineage(sql, paths, limit = LINEAGE_ROWS) {
  const found = new Map();
  const visited = new Set();
  const queue = [...new Set(paths.filter((path) => typeof path === "string" && path !== ""))];
  let cut = false;
  while (queue.length > 0 && !cut) {
    // Take one batch of newly reached paths and ask for all their prefixes in one query, not one per visited path.
    const frontier = [];
    while (queue.length > 0 && frontier.length < 128) {
      const path = queue.pop();
      if (visited.has(path)) continue;
      visited.add(path);
      frontier.push(path);
    }
    if (frontier.length === 0) continue;
    const prefixes = new Set();
    for (const path of frontier) for (const prefix of lineagePrefixes(path)) prefixes.add(prefix);
    const marks = JSON.stringify([...prefixes]);
    // full-scan-ok: the prefixes are exact keys of the src/dst indexes; this walks only the note's own lineage.
    const rows = all(
      sql.exec(
        `SELECT seq, src, dst, lost, vis, rv, vis_map, legacy FROM ws_move_old WHERE src IN (SELECT value FROM json_each(?)) OR dst IN (SELECT value FROM json_each(?))
         UNION ALL SELECT seq, src, dst, lost, vis, rv, vis_map, legacy FROM ws_move_log WHERE src IN (SELECT value FROM json_each(?)) OR dst IN (SELECT value FROM json_each(?))
         UNION ALL SELECT seq, src, dst, 1 AS lost, NULL AS vis, NULL AS rv, NULL AS vis_map, 0 AS legacy FROM ws_move_lost WHERE src IN (SELECT value FROM json_each(?)) OR dst IN (SELECT value FROM json_each(?))`,
        marks, marks, marks, marks, marks, marks,
      ),
    );
    for (const row of rows) {
      const seq = Number(row.seq);
      const src = row.src;
      const dst = row.dst;
      for (const path of frontier) {
        const srcCarries = typeof src === "string" && (path === src || path.startsWith(`${src}/`));
        const dstCarries = typeof dst === "string" && (path === dst || path.startsWith(`${dst}/`));
        if (!srcCarries && !dstCarries) continue;
        if (dstCarries) queue.push(src + path.slice(dst.length));
        // The note's own path after a row that carried it (or a folder above it) keeps walking forward through later moves.
        if (srcCarries && typeof dst === "string") queue.push(dst + path.slice(src.length));
        // A row landing inside the path (a folder of it moving, or a later move) keeps walking forward.
        if (typeof dst === "string" && (dst === path || dst.startsWith(`${path}/`))) queue.push(dst);
        if (typeof src === "string") queue.push(src);
      }
      if (found.has(seq)) continue;
      if (found.size >= limit) { cut = true; break; }
      found.set(seq, row);
    }
  }
  return { rows: wireRows([...found.values()].sort((a, b) => Number(a.seq) - Number(b.seq))), ...(cut ? { cut: true } : {}) };
}

/** Leave every link now in the live notes at or under `path` alone: the relative ones (1), or all of them (2). */
export function flagNotesAt(sql, path, flag) {
  const keys = all(sql.exec(`SELECT ${ROW_KEY} AS key FROM ws_rows r WHERE ${LIVE_NOTES_AT}`, path, path, path));
  for (const { key } of keys) if (typeof key === "string") flagNote(sql, key, flag);
}

export function flagNote(sql, key, flag) {
  sql.exec("DELETE FROM ws_link_state WHERE key = ?", key);
  sql.exec(
    "INSERT INTO ws_link_notes (key, saved, flag, rev) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET saved = excluded.saved, flag = MAX(flag, excluded.flag), rev = excluded.rev",
    key, stateOf(sql, "seq"), flag, bumpState(sql, "revs"),
  );
}

/**
 * Start the log, or drop it. Started (at launch, or when the switch comes back on), it knows nothing of the moves
 * before it, and nothing says which folder a relative link in a moved note was written in. So those links are left
 * alone: in every note under either end of a move the forwarding ledger holds or the mirror has not taken yet. The
 * ledger holds its last 1,000 moves; a note whose move has dropped off it reads as written now. No note is read here.
 */
export function prepareMoveLog(sql, { on, ledger = null, moves = [], now = Date.now() }) {
  if (!on) {
    for (const name of NAMES) sql.exec(`DROP TABLE IF EXISTS ${name}`);
    return false;
  }
  const started = moveLogKept(sql);
  // A log started before this change has no history of what it emptied: until the log next starts, a move missing
  // from its rows is not proof it never held it (`history` 0 makes the repair fall back to the queue time and start).
  const hadHistory = hasTable(sql, "ws_move_old");
  const hadColumn = (table, column) => {
    try { sql.exec(`SELECT ${column} FROM ${table} LIMIT 0`); return true; } catch { return false; }
  };
  const logBeforeVis = hasTable(sql, "ws_move_log") && !hadColumn("ws_move_log", "vis");
  const oldBeforeVis = hasTable(sql, "ws_move_old") && !hadColumn("ws_move_old", "vis");
  for (const statement of TABLES) sql.exec(statement);
  // An object that kept the log before `vis` was added gets the column here; SQLite refuses a second one.
  try { sql.exec("ALTER TABLE ws_move_log ADD COLUMN vis TEXT"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_move_log ADD COLUMN rv INTEGER"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_move_log ADD COLUMN vis_map TEXT"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_rule_vis ADD COLUMN active INTEGER NOT NULL DEFAULT 1"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_move_old ADD COLUMN vis TEXT"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_move_old ADD COLUMN rv INTEGER"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_move_old ADD COLUMN vis_map TEXT"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_move_log ADD COLUMN legacy INTEGER NOT NULL DEFAULT 0"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_move_old ADD COLUMN legacy INTEGER NOT NULL DEFAULT 0"); } catch { /* already there */ }
  try { sql.exec("ALTER TABLE ws_move_dirty ADD COLUMN expect_rv INTEGER"); } catch { /* already there */ }
  // Rows already in the log when visibility columns were first added came from an object that kept none: mark them
  // legacy so they stay followed as before, not mistaken for explicit unknown visibility.
  // full-scan-ok: one-time upgrade of an existing log, once when visibility columns are first added.
  if (logBeforeVis) sql.exec("UPDATE ws_move_log SET legacy = 1"); // full-scan-ok: one-time upgrade of an existing log.
  // full-scan-ok: one-time upgrade of an existing emptied history, once when visibility columns are first added.
  if (oldBeforeVis) sql.exec("UPDATE ws_move_old SET legacy = 1"); // full-scan-ok: one-time upgrade of an existing emptied history.
  seedRuleVis(sql);
  if (started) {
    if (!hadHistory) setState(sql, "history", 0);
    return true;
  }
  setState(sql, "startedAt", now);
  setState(sql, "history", 1);
  if (ledger === null) {
    // No ledger has been sent, so which notes moved cannot be told: every one is taken to have.
    // note-walk-ok: once, when the log starts with no forwarding ledger to say which notes moved, so every note is flagged
    const keys = all(sql.exec(`SELECT ${ROW_KEY} AS key FROM ws_rows r WHERE r.gone = 0 AND r.kind = 'file' AND r.path LIKE '%.md'`));
    for (const { key } of keys) if (typeof key === "string") flagNote(sql, key, 1);
  }
  const ends = new Set();
  for (const { from, to } of [...(ledger ?? []), ...moves]) for (const path of [from, to]) if (typeof path === "string" && path !== "") ends.add(path);
  for (const path of ends) flagNotesAt(sql, path, 1);
  return true;
}

/** The member rules as held, or `null`: read straight from `ws_meta`, as `rows.rules` caches the same text. */
function memberRules(sql) {
  const raw = all(sql.exec("SELECT value FROM ws_meta WHERE name = 'rules:member'"))[0]?.value;
  if (typeof raw !== "string") return null;
  try {
    const held = JSON.parse(raw);
    if (!held || !Array.isArray(held.folders) || !Array.isArray(held.notes)) return null;
    return { ...parsedRules(held), accessVersion: Number.isFinite(Number(held.accessVersion)) ? Number(held.accessVersion) : 0 };
  } catch {
    return null;
  }
}

/** What `to` is read by now and which rules version said it, or `null` where unknown (the trash and old copies). */
function destinationInfo(sql, to, held = memberRules(sql)) {
  if (typeof to !== "string" || to === "" || held === null || under(to, TRASH) || under(to, OLD_COPIES)) return { vis: null, rv: null, visMap: null };
  try {
    const vis = effectiveVisibility(to, held.rules, held.overrides);
    // A folder row reports the folder's visibility, and the narrower visibility of any live note it carried whose
    // own rule is narrower (a private child in a team folder): a pinned target carries its suffix to that note.
    let visMap = null;
    const kind = all(sql.exec("SELECT kind FROM ws_rows WHERE path = ? AND gone = 0 LIMIT 1", to))[0]?.kind;
    if (kind === "folder") {
      const files = all(sql.exec("SELECT path FROM ws_rows WHERE gone = 0 AND kind = 'file' AND (path = ? OR (path >= ? || '/' AND path < ? || '0'))", to, to, to));
      for (const file of files) {
        if (typeof file.path !== "string" || file.path === to) continue;
        const child = effectiveVisibility(file.path, held.rules, held.overrides);
        if (child === vis) continue;
        visMap ??= {};
        visMap[file.path.slice(to.length + 1)] = child;
      }
    }
    return { vis, rv: held.accessVersion, visMap };
  } catch {
    return { vis: null, rv: null, visMap: null };
  }
}

/**
 * Record the visibility changes a member-rules write makes (`rows.putRules`): each folder or note whose visibility
 * differs from the one held becomes an event at the new rules version. Used to judge a target's visibility at the
 * time the linking note moved, not only at its own last move (rule 8).
 */
/** Seed ws_rule_vis with the rules already held when the table is first created (before any change is recorded). */
function seedRuleVis(sql) {
  try {
    // full-scan-ok: an empty table check once when the log is prepared.
    if (all(sql.exec("SELECT 1 AS hit FROM ws_rule_vis LIMIT 1")).length > 0) return;
    const raw = all(sql.exec("SELECT value FROM ws_meta WHERE name = 'rules:member'"))[0]?.value;
    if (typeof raw !== "string") return;
    const held = JSON.parse(raw);
    if (!held || !Array.isArray(held.folders) || !Array.isArray(held.notes)) return;
    const rv = Number.isFinite(Number(held.accessVersion)) ? Number(held.accessVersion) : 0;
    const put = (kind, path, vis) => sql.exec("INSERT OR IGNORE INTO ws_rule_vis (kind, path, rv, vis, active) VALUES (?, ?, ?, ?, 1)", kind, path, rv, String(vis));
    for (const folder of held.folders) if (typeof folder?.prefix === "string") put("folder", folder.prefix, folder.visibility);
    for (const note of held.notes) if (typeof note?.path === "string") put("note", note.path, note.visibility);
  } catch {
    // no rules held yet; the first putRules seeds its folders and notes
  }
}

export function recordRuleVis(sql, oldRules, newRules) {
  if (!hasTable(sql, "ws_rule_vis") || !newRules || !Array.isArray(newRules.folders) || !Array.isArray(newRules.notes)) return;
  const rv = Number.isFinite(Number(newRules.accessVersion)) ? Number(newRules.accessVersion) : 0;
  const oldF = new Map((oldRules?.folders ?? []).map((f) => [f.prefix, f.visibility]));
  const newF = new Map(newRules.folders.map((f) => [f.prefix, f.visibility]));
  const oldN = new Map((oldRules?.notes ?? []).map((n) => [n.path, n.visibility]));
  const newN = new Map(newRules.notes.map((n) => [n.path, n.visibility]));
  const put = (kind, path, vis, active = 1) => sql.exec("INSERT INTO ws_rule_vis (kind, path, rv, vis, active) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, path, rv) DO UPDATE SET vis = excluded.vis, active = excluded.active", kind, path, rv, String(vis), active);
  for (const [path, vis] of newF) if (oldF.get(path) !== vis) put("folder", path, vis);
  for (const path of oldF.keys()) if (!newF.has(path)) put("folder", path, "private", 0);
  for (const [path, vis] of newN) if (oldN.get(path) !== vis) put("note", path, vis);
  for (const path of oldN.keys()) if (!newN.has(path)) put("note", path, "private", 0);
  try {
    pruneRuleVis(sql);
  } catch { /* log state not ready */ }
}

/**
 * Rule history keeps, per (kind, path), every event at or after the oldest retained move `rv` (`lo`) and the latest
 * event before `lo`: a retained move at `rv` may need the last change made before it (or the one that removed it).
 * With no retained move row carrying an `rv` at all, only the latest event per key is kept.
 */
export function pruneRuleVis(sql) {
  if (!hasTable(sql, "ws_rule_vis")) return;
  // full-scan-ok: ws_rule_vis keeps only rule changes and is small; reads the oldest retained move rules version.
  const [held] = all(sql.exec("SELECT MIN(rv) AS lo FROM (SELECT rv FROM ws_move_log WHERE rv IS NOT NULL UNION ALL SELECT rv FROM ws_move_old WHERE rv IS NOT NULL)"));
  const lo = held?.lo === null || held?.lo === undefined ? null : Number(held.lo);
  // Keep every event >= lo; among events < lo keep only the newest. The correlated lookup walks the primary key
  // (kind, path, rv) of the same key.
  const newerBelow = lo === null
    ? "SELECT 1 FROM ws_rule_vis r2 WHERE r2.kind = ws_rule_vis.kind AND r2.path = ws_rule_vis.path AND r2.rv > ws_rule_vis.rv"
    : "SELECT 1 FROM ws_rule_vis r2 WHERE r2.kind = ws_rule_vis.kind AND r2.path = ws_rule_vis.path AND r2.rv > ws_rule_vis.rv AND r2.rv < ?";
  const params = lo === null ? [] : [lo];
  // full-scan-ok: ws_rule_vis holds one row per changed rule, pruned after each push; this walks that small table.
  sql.exec(`DELETE FROM ws_rule_vis WHERE ${lo === null ? "" : "rv < ? AND "}EXISTS (${newerBelow})`, ...(lo === null ? [] : [lo, ...params]));
}

/** What `path` was read by at rules version `rv` (latest active event at or before it), default private. */
export function ruleVisAt(sql, path, rv) {
  if (typeof path !== "string" || path === "" || typeof sql?.exec !== "function") return { vis: "private", rv: 0 };
  try {
    if (!hasTable(sql, "ws_rule_vis")) return { vis: "private", rv: 0 };
    const noteRows = all(sql.exec("SELECT kind, path, rv, vis, active FROM ws_rule_vis WHERE kind = 'note' AND rv <= ?", rv));
    // full-scan-ok: folder prefixes are exact keys of the primary key (kind, path, rv); only ancestors of path are read.
    const folderRows = all(
      sql.exec(
        "SELECT kind, path, rv, vis, active FROM ws_rule_vis WHERE kind = 'folder' AND path IN (SELECT value FROM json_each(?)) AND rv <= ?",
        JSON.stringify(lineagePrefixes(path)), rv,
      ),
    );
    return ruleVisAtRows([...noteRows, ...folderRows], path, rv);
  } catch {
    return { vis: "private", rv: 0 };
  }
}

/**
 * Keep `vis` on the log rows written in this transaction, once the rules that judge them are in place: a move's
 * destination is read by the rules the move left, so a restore that comes back private says so here. Called by the
 * callers of `logMove` whose rules settle after the rows moved (`treeWrites.restore`, `moveWrites.moveTo`, `serve`
 * `ws.apply`). Rows from `fromSeq` on are refreshed.
 */
export function updateMoveVis(sql, fromSeq = 0) {
  if (!moveLogKept(sql)) return;
  // A zero/logless move must never refresh the whole retained log as if it were the move that just happened.
  if (!(Number(fromSeq) > 0)) return;
  const held = memberRules(sql);
  if (held === null) return;
  for (const row of all(sql.exec("SELECT seq, dst FROM ws_move_log WHERE seq >= ? AND dst IS NOT NULL", fromSeq))) {
    const { vis, rv, visMap } = destinationInfo(sql, row.dst, held);
    sql.exec("UPDATE ws_move_log SET vis = ?, rv = ?, vis_map = ? WHERE seq = ?", vis, rv, visMap === null ? null : JSON.stringify(visMap), Number(row.seq));
  }
}

/** Write one row, or, where the log will not take it, a lost one beside it. Never fails the change it describes. */
function write(sql, { from, to, lost = false, at, vis = null, rv = null, visMap = null }) {
  let seq = 0;
  try {
    seq = bumpState(sql, "seq");
    sql.exec("INSERT INTO ws_move_log (seq, src, dst, lost, at, vis, rv, vis_map) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", seq, from, to, lost ? 1 : 0, at, vis, rv, visMap === null ? null : JSON.stringify(visMap));
    if (lost) bumpState(sql, "losses");
  } catch (error) {
    try {
      if (seq === 0) seq = stateOf(sql, "seq") + 1;
      sql.exec("INSERT INTO ws_move_lost (seq, src, dst, at) VALUES (?, ?, ?, ?)", seq, from, to, at);
      setState(sql, "seq", seq);
      bumpState(sql, "losses");
    } catch {
      say("move_log_row_dropped", {});
    }
    lost = true;
    say("move_log_row_failed", { reason: String(error?.name ?? "Error") });
  }
  if (lost) say("move_log_row_lost", {});
  return seq;
}

/** A file or folder is at `to` now, and was at `from`; `to: null` for one erased. Answers its log number, or 0. */
export function logMove(sql, { from, to, at }) {
  if (!moveLogKept(sql) || from === to) return 0;
  // An old copy is as good as gone: nothing should ever be pointed at one.
  const gone = to === null || under(to, OLD_COPIES);
  if (under(from, OLD_COPIES)) {
    // Out of the old copies, or erased there. No link followed it in, and what its own meant is not known any more.
    if (!gone) flagNotesAt(sql, to, 2);
    return 0;
  }
  const dest = gone ? null : to;
  const { vis, rv, visMap } = destinationInfo(sql, dest);
  return write(sql, { from, to: dest, at, vis, rv, visMap });
}

/** A change between two places that could not be put in order. */
const logLost = (sql, from, to, at) => write(sql, { from, to, lost: true, at });

/** A note that has just come to be, or come back: its links were written now, not before the moves it was not here for. */
export function noteBorn(sql, key) {
  if (typeof key !== "string" || !moveLogKept(sql)) return;
  const seq = stateOf(sql, "seq");
  if (seq === stateOf(sql, "base") && all(sql.exec("SELECT 1 FROM ws_link_notes WHERE key = ?", key)).length === 0) return;
  sql.exec("DELETE FROM ws_link_state WHERE key = ? AND mark = 0 AND pin IS NULL", key);
  sql.exec(
    "INSERT INTO ws_link_notes (key, saved, flag, rev) VALUES (?, ?, 0, ?) ON CONFLICT(key) DO UPDATE SET saved = excluded.saved, rev = excluded.rev",
    key, seq, bumpState(sql, "revs"),
  );
}

const KIND = "r.id AS id, r.path AS path, r.kind AS kind, r.gone AS gone";
const heldRow = (sql, id) => all(sql.exec(`SELECT ${KIND}, ${ROW_KEY} AS key FROM ws_rows r WHERE r.id = ?`, id))[0] ?? null;
/** Rows standing where a pushed row wants to be, at most this many: past it the order is not worked out. */
const STANDING = 500;
/** Places looked over for one batch before the rest of it is taken as lost, so no push holds the object. */
const LOOKS = 20_000_000;

/**
 * The rows the log takes for a batch of changes, in an order that is true: each one lands where nothing stands. The
 * control plane says only where each row ended up, and rows may have traded places, so the batch is played out here,
 * folders before what they hold. A change that never finds its place free is lost.
 *
 * `changes`: `{id, from, to, kind}`, `to: null` for erased. `standing`: every other row at or under a place one wants.
 */
export function orderChanges(changes, standing, blocked = new Set()) {
  const at = new Map(standing.map((row) => [row.id, row.path]));
  for (const change of changes) at.set(change.id, change.from);
  const depth = (path) => path.split("/").length;
  const rank = (change) => (change.to === null ? 0 : change.kind === "folder" ? 1 : 2);
  let waiting = [...changes].sort((a, b) => rank(a) - rank(b) || depth(a.from) - depth(b.from));
  const rows = [];
  let looks = 0;
  const carry = (from, to) => {
    for (const [id, path] of at) if (under(path, from)) to === null ? at.delete(id) : at.set(id, to + path.slice(from.length));
  };
  const free = (change, here) => {
    looks += at.size;
    if (looks > LOOKS || blocked.has(change.id) || under(change.to, here) || under(here, change.to)) return false;
    for (const [id, path] of at) if (id !== change.id && under(path, change.to) && !under(path, here)) return false;
    return true;
  };
  for (let moved = true; moved && waiting.length > 0; ) {
    moved = false;
    const left = [];
    for (const change of waiting) {
      const here = at.get(change.id);
      if (here === undefined || here === change.to) {
        moved = true;
        continue;
      }
      if (change.to === null ? blocked.has(change.id) : !free(change, here)) {
        left.push(change);
        continue;
      }
      rows.push({ from: here, to: change.to, lost: false });
      if (change.to === null) at.delete(change.id);
      else if (change.kind === "folder") carry(here, change.to);
      else at.set(change.id, change.to);
      moved = true;
    }
    waiting = left;
  }
  for (const change of waiting) rows.push({ from: at.get(change.id) ?? change.from, to: change.to ?? change.from, lost: true });
  return rows;
}

/** Write what `before` and `after` say changed: moves and erasures in order, then the notes that came to be. */
function logDifference(sql, { before, after, standing, blocked, twice, at }) {
  const changes = [];
  const born = [];
  for (const [id, now] of after) {
    const was = before.get(id) ?? null;
    if (was !== null && now !== null && was.path !== now.path) changes.push({ id, from: was.path, to: now.path, kind: now.kind });
    else if (was !== null && now === null && was.kind === "file") changes.push({ id, from: was.path, to: null, kind: "file" });
    else if (was === null && now !== null && now.kind === "file") born.push(now);
  }
  // Two rows held one name, so which note a link to it means cannot be told, whichever of them moves.
  for (const change of changes) if (twice.has(change.from)) blocked.add(change.id);
  for (const row of orderChanges(changes, standing, blocked)) {
    if (row.lost) logLost(sql, row.from, row.to, at);
    else logMove(sql, { from: row.from, to: row.to, at });
  }
  for (const note of born) {
    if (twice.has(note.path)) logLost(sql, note.path, note.path, at);
    noteBorn(sql, note.key);
  }
}

const liveOnly = (row) => (row !== null && Number(row.gone) === 0 ? row : null);

/**
 * Run `work`, which takes rows the control plane pushed, and log the places it changed. `rows` are the pushed rows and
 * `removed` the ids taken away. Called inside the storage transaction the rows land in.
 */
export function watchPush(sql, { rows: pushed, removed: taken, now = Date.now() }, work) {
  if (!moveLogKept(sql)) return work();
  const rows = Array.isArray(pushed) ? pushed : [];
  const removed = Array.isArray(taken) ? taken : [];
  const ids = [...new Set([...rows.map((row) => row?.id), ...removed].filter((id) => typeof id === "string"))];
  const wants = new Map(rows.filter((row) => typeof row?.id === "string" && typeof row?.path === "string").map((row) => [row.id, row.path]));
  let seen = null;
  try {
    const before = new Map();
    const standing = new Map();
    const blocked = new Set();
    const twice = new Set();
    for (const id of ids) {
      const held = liveOnly(heldRow(sql, id));
      before.set(id, held);
      const to = wants.get(id);
      if (held !== null && to === held.path) continue;
      if (held !== null && all(sql.exec("SELECT 1 FROM ws_rows WHERE path = ? AND gone = 0 AND id <> ? LIMIT 1", held.path, id)).length > 0) twice.add(held.path);
      if (to === undefined) continue;
      const there = all(sql.exec("SELECT id, path FROM ws_rows WHERE gone = 0 AND id <> ? AND (path = ? OR (path >= ? || '/' AND path < ? || '0')) LIMIT ?", id, to, to, to, STANDING));
      if (there.length === STANDING) blocked.add(id);
      for (const row of there) standing.set(row.id, row);
    }
    seen = { before, standing: [...standing.values()], blocked, twice };
  } catch (error) {
    say("move_log_push_unread", { reason: String(error?.name ?? "Error") });
  }
  const result = work();
  try {
    if (seen === null) throw new Error("the rows before this push were not read");
    const after = new Map(ids.map((id) => [id, liveOnly(heldRow(sql, id))]));
    // A new row where one already stands is only known once it is in.
    for (const [id, now] of after) {
      if (now === null || seen.before.get(id) !== null || now.kind !== "file") continue;
      if (all(sql.exec("SELECT 1 FROM ws_rows WHERE path = ? AND gone = 0 AND id <> ? LIMIT 1", now.path, id)).length > 0) seen.twice.add(now.path);
    }
    logDifference(sql, { ...seen, after, at: now });
  } catch (error) {
    say("move_log_push_lost", { reason: String(error?.name ?? "Error") });
    for (const id of ids) {
      const was = seen?.before.get(id)?.path ?? null;
      const to = wants.get(id) ?? was;
      if (to !== null) logLost(sql, was ?? to, to, now);
    }
  }
  return result;
}

const inOne = (store, work) => (typeof store.transact === "function" ? store.transact(work) : work());
/**
 * Mark the log rows written between `beforeSeq` and `afterSeq` as written before their final rules arrived. `expectRv`
 * is the member-rules version the push named as its companion; `null` where the push named none (no rules follow it).
 */
export function markVisDirty(sql, beforeSeq, afterSeq, expectRv = null) {
  if (!moveLogKept(sql)) return;
  const expected = Number.isFinite(expectRv) ? Number(expectRv) : null;
  sql.exec(
    "INSERT OR IGNORE INTO ws_move_dirty (seq, expect_rv) SELECT seq, ? FROM ws_move_log WHERE seq > ? AND seq <= ?",
    expected, beforeSeq, afterSeq,
  );
}

/**
 * Settle pending rows only against the companion rules push their own push named, and only by narrowing the visibility
 * already recorded: a later, unrelated rules push never widens a move row's `vis`/`visMap` or advances its `rv`.
 */
export function refreshDirtyVis(sql) {
  if (!moveLogKept(sql)) return;
  const held = memberRules(sql);
  if (held === null) return;
  const version = Number(held.accessVersion);
  // full-scan-ok: only rows waiting for their rules push, bounded by one snapshot's moves.
  for (const dirty of all(sql.exec("SELECT seq, expect_rv FROM ws_move_dirty"))) {
    const expected = dirty.expect_rv === null || dirty.expect_rv === undefined ? null : Number(dirty.expect_rv);
    if (expected !== null && version < expected) continue;
    // The exact companion settles rv even when the destination's visibility is unchanged; a row whose push named no
    // version (old control plane) or whose companion was skipped narrows only, and advances rv only for the version
    // that actually narrowed it. Nothing here ever widens vis/visMap.
    const companion = expected !== null && version === expected;
    let table = "ws_move_log";
    let row = all(sql.exec("SELECT seq, dst, vis, rv, vis_map FROM ws_move_log WHERE seq = ?", Number(dirty.seq)))[0];
    if (row === undefined) {
      table = "ws_move_old";
      row = all(sql.exec("SELECT seq, dst, vis, rv, vis_map FROM ws_move_old WHERE seq = ?", Number(dirty.seq)))[0];
    }
    sql.exec("DELETE FROM ws_move_dirty WHERE seq = ?", Number(dirty.seq));
    if (row === undefined) continue;
    const next = destinationInfo(sql, row.dst, held);
    let vis = row.vis ?? null;
    let rv = row.rv === null || row.rv === undefined ? null : Number(row.rv);
    let map = null;
    if (typeof row.vis_map === "string") {
      try { map = JSON.parse(row.vis_map); } catch { map = null; }
    }
    let narrowed = false;
    // Only narrow: a dirty row's recorded visibility may never be widened by a later rules push.
    if (typeof vis === "string" && typeof next.vis === "string" && next.vis !== vis && narrowerVisibility(vis, next.vis) === next.vis) {
      vis = next.vis;
      narrowed = true;
    }
    if (next.visMap && typeof vis === "string") {
      for (const [suffix, child] of Object.entries(next.visMap)) {
        if (typeof child !== "string") continue;
        const have = map !== null && Object.prototype.hasOwnProperty.call(map, suffix) ? map[suffix] : vis;
        if (child !== have && narrowerVisibility(have, child) === child) {
          map ??= {};
          map[suffix] = child;
          narrowed = true;
        }
      }
    }
    if (companion) rv = next.rv;
    else if (narrowed && next.rv !== null) rv = next.rv;
    sql.exec(`UPDATE ${table} SET vis = ?, rv = ?, vis_map = ? WHERE seq = ?`, vis, rv, map === null ? null : JSON.stringify(map), Number(row.seq));
  }
}
/** `watchPush` in a storage transaction of its own. */
export const loggedPush = (store, change, work, expectRv = null) =>
  inOne(store, () => {
    const before = moveLogKept(store.sql) ? stateOf(store.sql, "seq") : 0;
    const result = watchPush(store.sql, change, work);
    if (moveLogKept(store.sql)) markVisDirty(store.sql, before, stateOf(store.sql, "seq"), expectRv);
    return result;
  });
/** The store's rows, with a `put` that is logged. */
export const loggedRows = (store, expectRv = null) =>
  Object.assign(Object.create(store.rows), { put: (rows) => loggedPush(store, { rows }, () => store.rows.put(rows), expectRv) });
/** A page of a whole copy only waits its turn, and the last one swaps every row; a page to merge is a push. */
export const loggedSnapshot = (store, { rows, last, mode, rulesVersion }, work) =>
  inOne(store, () => {
    const before = moveLogKept(store.sql) ? stateOf(store.sql, "seq") : 0;
    const result = last === true && mode !== "merge" ? watchSnapshot(store.sql, {}, work) : watchPush(store.sql, { rows: mode === "merge" ? rows : [] }, work);
    if (moveLogKept(store.sql)) markVisDirty(store.sql, before, stateOf(store.sql, "seq"), Number.isFinite(rulesVersion) ? rulesVersion : null);
    return result;
  });

/** Run `work`, which swaps in a whole copy of the rows, and log the places that differ. */
export function watchSnapshot(sql, { now = Date.now() } = {}, work) {
  if (!moveLogKept(sql)) return work();
  // full-scan-ok: a whole copy replaces every row, so every row is compared; it runs when the control plane sends one.
  const live = () => new Map(all(sql.exec(`SELECT ${KIND}, ${ROW_KEY} AS key FROM ws_rows r WHERE r.gone = 0`)).map((row) => [row.id, row]));
  const before = live();
  const result = work();
  const after = live();
  for (const id of before.keys()) if (!after.has(id)) after.set(id, null);
  const wanted = new Set();
  for (const [id, row] of after) if (row !== null && before.has(id) && before.get(id).path !== row.path) wanted.add(row.path);
  const twice = new Set();
  const named = new Set();
  for (const row of before.values()) named.has(row.path) ? twice.add(row.path) : named.add(row.path);
  const standing = [];
  for (const row of before.values()) {
    for (let path = row.path; path !== ""; path = path.slice(0, Math.max(0, path.lastIndexOf("/")))) {
      if (!wanted.has(path)) continue;
      standing.push(row);
      break;
    }
  }
  logDifference(sql, { before, after, standing, blocked: new Set(), twice, at: now });
  return result;
}
