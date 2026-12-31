/**
 * Following the links that moves left behind, and emptying the log once none is waiting (`moveLog.js`,
 * `docs/decisions/storage-and-credentials/moved-note-links.md`).
 *
 * The log is read oldest row first. For each, the notes it may have changed the meaning of a link in are the ones it
 * carried, the ones whose links name what it carried (`ws_links`, `facts.js`), and the ones remembering a place in the
 * trash. A row with no such note still behind it is done with (`settled`), and is never looked at again.
 *
 * The control plane's repair takes the notes a page at a time (`waiting`), works out each link there, and saves
 * (`linkSave.js`). When a page finds nothing left at the newest number, and nothing is on its way either to or from the
 * control plane, the log is emptied: always whole, never part of it, and never inside a move.
 *
 * If that has not happened after a week, or 10,000 moves, or once a repair is given up on, the object empties it alone
 * (`run`, on its alarm, a slice at a time). It changes no text: a link that still waits is left alone from then on, and
 * every other one counts as written now.
 */

import { readerReaches, recordToWire, sealedRecord, sealedWaiting, settleNote, under, moveReplay, TRASH, OLD_COPIES } from "../moves/linkReplay.js";
import { indexableText, isEncryptedNote } from "../encryption/format.js";
import { LIVE_NOTES_AT, ROW_KEY, pruneRuleVis, rowsLineage, rowsPast, ruleVisAt, setState, stateOf } from "./moveLog.js";
import { canSee, effectiveVisibility } from "../privacy/engine.js";
import { parsedRules } from "./parsedRules.js";
import { forgetRecord, movedSince, placeOf, readRecord, writeRecord } from "./linkNumbers.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Notes one page carries, and the characters of text it stops past; the first note always goes. */
export const PAGE_NOTES = 50;
export const PAGE_CHARS = 4_000_000;
/** Log rows one call reads past before it hands back, so no call holds the object. */
const ROWS_PER_CALL = 400;
/** When the object empties the log alone. */
export const LOG_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
export const LOG_ROWS = 10_000;
/** Notes one slice of that settles, and the pause before the next. */
const SLICE_NOTES = 25;
const SLICE_GAP_MS = 250;
/** How soon a sweep that could not run is tried again. */
const RETRY_MS = 5 * 60 * 1000;

/**
 * Whether the log ever held the move of `from` to `dest`, by the row itself or a folder row above it, in the current
 * log or one it has emptied. Asked for the old name's folders alone, through the index on `src`.
 */
function loggedMove(sql, from, dest) {
  const folders = [];
  for (let at = from; at !== ""; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) folders.push(at);
  // One JSON parameter, not one per folder: a deep path can have more folders than a statement's bound-parameter cap.
  const marks = JSON.stringify(folders);
  const rows = all(
    sql.exec(
      `SELECT src, dst, lost FROM ws_move_log WHERE src IN (SELECT value FROM json_each(?))
       UNION ALL SELECT src, dst, 1 AS lost FROM ws_move_lost WHERE src IN (SELECT value FROM json_each(?))
       UNION ALL SELECT src, dst, lost FROM ws_move_old WHERE src IN (SELECT value FROM json_each(?))`,
      marks, marks, marks,
    ),
  );
  // A lost row still names the move it saw; one to another place is not this pair's move.
  if (rows.some((row) => row.dst !== null && `${row.dst}${from.slice(row.src.length)}` === dest)) return true;
  // With an old log's history missing or pruned, "not found" is unknown, not "never held": the repair falls back.
  return stateOf(sql, "history") === 1 ? false : null;
}

/**
 * `sql` and `objects` are the object's; `current()` reads its link index up to date and says whether it is; `busy()`
 * says whether a move or an access change is on its way to or from the control plane.
 */
export function linkSweep(sql, { objects, numbers, current, busy, now = Date.now, rules = () => null }) {
  let retryAt = 0;

  const waits = (record, seq) => {
    if (record.saved < seq && record.flag !== 2) return true;
    for (const state of record.links.values()) if (!state.mark && state.since < seq) return true;
    return false;
  };

  /** The keys of the notes one row may have changed a link in, each once. */
  function touchedBy(row, unlisted) {
    // A note with more links than the index keeps is asked about whatever moved.
    const keys = new Set(unlisted);
    const add = (query, ...binds) => {
      for (const { key } of all(sql.exec(query, ...binds))) if (typeof key === "string") keys.add(key);
    };
    const places = row.lost ? [row.from, row.to] : [row.to];
    for (const path of new Set(places)) if (path !== null) add(`SELECT ${ROW_KEY} AS key FROM ws_rows r WHERE ${LIVE_NOTES_AT}`, path, path, path);
    for (const path of new Set(row.lost ? [row.from, row.to] : [row.from])) {
      if (path === null) continue;
      add("SELECT DISTINCT key FROM ws_links WHERE kind = 'path' AND (target = ? OR (target >= ? || '/' AND target < ? || '0'))", path, path, path);
      add("SELECT DISTINCT key FROM ws_link_state WHERE pin IS NOT NULL AND (pin = ? OR (pin >= ? || '/' AND pin < ? || '0'))", path, path, path);
    }
    return keys;
  }

  /**
   * The next notes with a link behind the log, and how far it is settled: `{notes, more}`. `more` where rows are left to
   * read, whether or not a note was found. `skip` are notes that could not be done: they hold the log, not the page.
   */
  function scan(limit, skip = new Set()) {
    const tip = stateOf(sql, "seq");
    const notes = new Map();
    let settled = stateOf(sql, "settled");
    let clean = true;
    const rows = rowsPast(sql, settled, ROWS_PER_CALL);
    let read = 0;
    const unlisted = rows.length === 0 ? [] : all(sql.exec("SELECT key FROM ws_facts WHERE whole = 0")).map(({ key }) => key);
    for (const row of rows) {
      if (notes.size >= limit) break;
      read += 1;
      let waiting = false;
      for (const key of touchedBy(row, unlisted)) {
        if (notes.has(key)) {
          waiting = true;
          continue;
        }
        const record = readRecord(sql, key);
        if (!waits(record, row.seq)) continue;
        const path = placeOf(sql, key);
        if (path === null || objects.head(key) === null) continue;
        waiting = true;
        if (!skip.has(key) && notes.size < limit) notes.set(key, { key, path, record });
      }
      clean = clean && !waiting;
      if (clean) settled = row.seq;
    }
    const more = notes.size > 0 || read < rows.length || (rows.length === ROWS_PER_CALL && settled < tip);
    // Every number up to the newest is behind us, whether or not a row was kept for it.
    if (clean && !more) settled = tip;
    if (settled > stateOf(sql, "settled")) setState(sql, "settled", settled);
    return { notes: [...notes.values()], more, done: settled === tip };
  }

  /** The notes at `paths`, as `scan` answers them. */
  const notesAt = (paths) =>
    paths.slice(0, PAGE_NOTES).flatMap((path) => {
      const [row] = all(sql.exec(`SELECT ${ROW_KEY} AS key FROM ws_rows r WHERE r.path = ? AND r.gone = 0 AND r.kind = 'file' LIMIT 1`, path));
      return typeof row?.key === "string" && objects.head(row.key) !== null ? [{ key: row.key, path, record: readRecord(sql, row.key) }] : [];
    });

  const isLive = (path) => !under(path, TRASH) && !under(path, OLD_COPIES) && all(sql.exec("SELECT 1 FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' LIMIT 1", path)).length > 0;
  const textOf = (key) => new TextDecoder().decode(objects.get(key, {})?.body ?? new Uint8Array(0));

  /** Forget the whole log. Every link is as good as written now, but the ones left alone and the places in the trash. */
  function empty(early) {
    const seq = stateOf(sql, "seq");
    // full-scan-ok: once each time the log empties.
    const rows = all(sql.exec("SELECT COUNT(*) AS n FROM ws_move_log"))[0].n;
    // Keep what the log held, so a repair can still tell a logged move it emptied from one made before the log began.
    // full-scan-ok: moves the whole log to its emptied history, once each time the log empties.
    sql.exec("INSERT OR IGNORE INTO ws_move_old (seq, src, dst, lost, at, vis, rv, vis_map, legacy) SELECT seq, src, dst, lost, at, vis, rv, vis_map, legacy FROM ws_move_log"); // full-scan-ok: whole log, once when it empties
    sql.exec("INSERT OR IGNORE INTO ws_move_old (seq, src, dst, lost, at, vis, rv, vis_map, legacy) SELECT seq, src, dst, 1, at, NULL, NULL, NULL, 0 FROM ws_move_lost"); // full-scan-ok: whole lost list, once when the log empties
    sql.exec("DELETE FROM ws_move_log");
    sql.exec("DELETE FROM ws_move_lost");
    // Pending dirty rows stay pending: their seq now lives in ws_move_old, and refreshDirtyVis settles them there.
    // Bound the emptied history: older than the log's own week, or past twice its row cap. Once a row is let go,
    // a move missing from the history is unknown, and the repair falls back to the queue time against the start.
    const hi = Number(all(sql.exec("SELECT MAX(seq) AS hi FROM ws_move_old"))[0]?.hi ?? 0);
    const expired = all(sql.exec("SELECT 1 AS hit FROM ws_move_old WHERE at < ? LIMIT 1", now() - LOG_KEPT_MS))[0];
    if (hi > LOG_ROWS * 2 || expired !== undefined) {
      if (hi > LOG_ROWS * 2) sql.exec("DELETE FROM ws_move_old WHERE seq <= ?", hi - LOG_ROWS * 2);
      if (expired !== undefined) sql.exec("DELETE FROM ws_move_old WHERE at < ?", now() - LOG_KEPT_MS);
      setState(sql, "history", 0);
    }
    // full-scan-ok: once each time the log empties; keeps rule history its retained move rows can still ask about.
    pruneRuleVis(sql);
    setState(sql, "base", seq);
    setState(sql, "settled", seq);
    setState(sql, "early", 0);
    // full-scan-ok: once each time the log empties, over what differs from "written now".
    sql.exec("DELETE FROM ws_link_notes WHERE key NOT IN (SELECT key FROM objects)");
    // full-scan-ok: once each time the log empties, over what differs from "written now".
    sql.exec("DELETE FROM ws_link_state WHERE key NOT IN (SELECT key FROM objects)");
    // full-scan-ok: once each time the log empties, over what differs from "written now".
    sql.exec("UPDATE ws_link_state SET since = ? WHERE mark = 0", seq);
    // A link that only said "written now" says what its note says, unless its note is one whose links are left alone.
    // full-scan-ok: once each time the log empties, over what differs from "written now".
    sql.exec("DELETE FROM ws_link_state WHERE mark = 0 AND pin IS NULL AND key NOT IN (SELECT key FROM ws_link_notes WHERE flag > 0)");
    // full-scan-ok: once each time the log empties, over what differs from "written now".
    sql.exec("DELETE FROM ws_link_notes WHERE flag = 0 AND key NOT IN (SELECT key FROM ws_link_state)");
    // full-scan-ok: once each time the log empties, over what differs from "written now".
    sql.exec("UPDATE ws_link_notes SET saved = ?", seq);
    console.log(JSON.stringify({ event: "move_log_emptied", rows: Number(rows), early }));
  }
  const holdsRows = () => stateOf(sql, "seq") > stateOf(sql, "base");

  const sweep = {
    /**
     * A page of the notes to look at: `{behind}` where a change is on its way or the link index is not up to date yet, and
     * the caller asks again later; else `{tip, base, losses, rows, notes, more}`, everything a repair needs of the log and
     * each note, read at once. The page that finds nothing left empties the log.
     *
     * `moved` is every move past `since` (all the log keeps, without one), read before it is emptied, so a repair that asks
     * again and again misses none. `of` asks for the notes at these paths instead, waiting or not, and empties nothing;
     * `withRows: false` answers without rows (the names pass asks for its targets first), and `lineage` names the paths
     * whose move history to return beside the asked notes' own, bounded with `rowsCut: true` when the walk is cut.
     */
    waiting({ skip = [], limit = PAGE_NOTES, since = null, of = null, withRows = true, lineage = [] } = {}) {
      if (busy() || !current()) return { behind: true };
      const found = of === null ? scan(Math.max(1, Math.min(PAGE_NOTES, limit)), new Set(skip)) : { notes: notesAt(of), more: false, done: false };
      const rulesVersion = rules()?.accessVersion ?? null;
      const stamp = { tip: stateOf(sql, "seq"), base: stateOf(sql, "base"), losses: stateOf(sql, "losses"), started: stateOf(sql, "startedAt") };
      const moved = rowsPast(sql, since ?? stamp.base);
      if (found.done && holdsRows()) empty(false);
      const notes = [];
      let chars = 0;
      let oldest = stamp.tip;
      for (const { key, path, record } of found.notes) {
        if (notes.length > 0 && chars >= PAGE_CHARS) break;
        const text = textOf(key);
        chars += text.length;
        oldest = Math.min(oldest, record.saved, ...[...record.links.values()].filter((state) => !state.mark).map((state) => state.since));
        notes.push({ key, path, etag: objects.head(key).etag, rev: record.rev, record: recordToWire(record), text });
      }
      // full-scan-ok: rule visibility changes are small and travel with a repair page so it can judge at a note's move.
      const ruleVis = all(sql.exec("SELECT kind, path, rv, vis, active FROM ws_rule_vis"));
      if (of !== null) {
        if (withRows === false) return { ...stamp, rulesVersion, ruleVis, rows: [], rowsOmitted: true, moved, notes, more: found.more };
        // The names pass asks for the note and the paths its links name: only rows carrying those, bounded and cut-marked.
        const asked = notes.length === 0 ? [] : [...new Set([...notes.map((note) => note.path), ...lineage])];
        const picked = asked.length === 0 ? { rows: [] } : rowsLineage(sql, asked);
        return { ...stamp, rulesVersion, ruleVis, rows: picked.rows, ...(picked.cut === true ? { rowsCut: true } : {}), moved, notes, more: found.more };
      }
      const rows = notes.length === 0 ? [] : rowsPast(sql, oldest);
      return { ...stamp, rulesVersion, ruleVis, rows, moved, notes, more: found.more };
    },

    /**
     * Whether a file stood at each of `paths` at number `at`, by where it is now; and, when `to` names a destination
     * for each path, whether the log ever held that move (now or emptied before), by its own row or a folder row above
     * it. A name that moved before the log began has no row there.
     */
    live({ at, paths, to = undefined }) {
      const replay = moveReplay(rowsPast(sql, at));
      const live = paths.map((path) => {
        const here = replay.forward(path, at);
        return typeof here === "string" && all(sql.exec("SELECT 1 FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' LIMIT 1", here)).length > 0;
      });
      if (!Array.isArray(to) || to.length !== paths.length) return { live };
      return { live, logged: paths.map((path, index) => loggedMove(sql, path, to[index])) };
    },

    /** Whether what a repair read of a note, and of the log, is still so. The note may have moved: the log says where. */
    holds({ key, etag, rev, base, losses }) {
      return objects.head(key)?.etag === etag && readRecord(sql, key).rev === rev && stateOf(sql, "base") === base && stateOf(sql, "losses") === losses;
    },

    /** Keep what a repair decided of notes whose text stays as it is. Answers the keys that had changed since it read. */
    settle({ notes, base, losses }) {
      const stale = [];
      for (const note of notes) {
        if (sweep.holds({ ...note, base, losses })) writeRecord(sql, note.key, { ...note.record, links: new Map(note.record.links) });
        else stale.push(note.key);
      }
      return { stale };
    },

    /** A repair has been given up on: empty the log alone, soon. */
    expire() {
      if (holdsRows()) setState(sql, "early", 1);
    },

    /** When the object should next look at emptying the log alone, or `null`. */
    wake() {
      if (!holdsRows()) return null;
      if (stateOf(sql, "early") === 1 || stateOf(sql, "seq") - stateOf(sql, "base") > LOG_ROWS) return Math.max(retryAt, now());
      const [first] = all(sql.exec("SELECT at FROM ws_move_log WHERE seq = (SELECT MIN(seq) FROM ws_move_log)"));
      return Math.max(retryAt, (first === undefined ? now() : Number(first.at)) + LOG_KEPT_MS);
    },

    /** One slice of emptying it alone. */
    run() {
      const due = sweep.wake();
      if (due === null || due > now()) return;
      setState(sql, "early", 1);
      if (!current()) {
        retryAt = now() + RETRY_MS;
        return;
      }
      const found = scan(SLICE_NOTES);
      const tip = stateOf(sql, "seq");
      const heldRules = rules();
      const parsed = heldRules === null ? null : parsedRules(heldRules);
      for (const { key, path, record } of found.notes) {
        const raw = textOf(key);
        const reach = (target, seen) => {
          if (parsed === null) return false;
          if (!canSee(target, "private", parsed.rules, parsed.overrides, null)) return false;
          const reader = effectiveVisibility(path, parsed.rules, parsed.overrides);
          return readerReaches(reader, effectiveVisibility(target, parsed.rules, parsed.overrides), seen);
        };
        const next = isEncryptedNote(raw)
          ? movedSince(sql, key, record.saved)
            ? sealedRecord(tip)
            : sealedWaiting(record, tip, (pin, since) => numbers.replayNow().forwardVisited(pin, since, Infinity, true), reach, {
              place: path,
              replay: numbers.replayNow(),
              ruleAt: (target, rv) => ruleVisAt(sql, target, rv),
              rulesVersion: heldRules?.accessVersion ?? null,
            })
          : settleNote({ place: path, note: record, text: indexableText(raw), replay: numbers.replayNow(), tip, live: isLive, rewrite: false, reaches: reach, rulesVersion: heldRules?.accessVersion ?? null, ruleAt: (target, rv) => ruleVisAt(sql, target, rv) }).record;
        writeRecord(sql, key, next);
      }
      if (found.done) empty(true);
      retryAt = now() + SLICE_GAP_MS;
    },

    forget: (key) => forgetRecord(sql, key),
    /** For the operator's readout and the tests: counts and numbers, never a path. */
    stats: () => ({
      seq: stateOf(sql, "seq"),
      base: stateOf(sql, "base"),
      settled: stateOf(sql, "settled"),
      losses: stateOf(sql, "losses"),
      // full-scan-ok: read for the operator's readout and the tests alone.
      rows: Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_move_log"))[0].n),
      // full-scan-ok: read for the operator's readout and the tests alone.
      leftAlone: Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_link_state WHERE mark = 1"))[0].n),
    }),
  };
  return sweep;
}
