/**
 * A grep answered from the trigram index (`grepIndex.js`): the notes the index offers, taken in path order and read
 * and matched one by one, until the answer is full.
 *
 * **Which notes.** The index keeps a note by number, and an answer is in path order (`compareKeys`), so that its cursor
 * is a path and the next page can come from here or from the grep that reads every note (`grepHere.js`). So the index
 * is asked for every note it offers first, and only then is any read: a few are looked up and sorted; many are found by
 * walking the paths from the cursor, which stops once the page is full.
 *
 * **Judged before it is read**, each note as its turn comes. A reader who sees team notes alone, which is every member
 * none of whose names is in the rules, is never answered from, or slowed by, the private tables. Nothing in an answer
 * (`read`, `encrypted` and whether there is more included) depends on a note its reader may not see.
 *
 * **Other requests get in** on the budget of `grepHere.js`, and may save, move, hide or delete a note meanwhile, or
 * bring the index up to date. After each turn `sync` looks at every note changed since the grep began: one already
 * taken is taken again as it is now, or dropped, and one still to come is read from its own text and not by what the
 * index said of it. Changed rules, or too many changes, are not answered from here at all.
 */

import { ownFoldersOf, readsAsGuest, SEALED } from "../privacy/engine.js";
import { compareKeys } from "../tree/served.js";
import { isArchived } from "../search/priors.js";
import { matchingLines, matchingLinesOfBytes } from "../search/grep.js";
import { parsedRules } from "./parsedRules.js";
import { APART, asText, ENCRYPTED, FIELDS, formOf, isCodeResultOf, PARTS_PER_NOTE, PLAIN, TABLES, viewOf, WHOLE } from "./grepIndexParts.js";

/** Notes changed since the last catch-up a grep reads whole; past either, it is not answered from the index. */
export const FRESH_NOTES = 100;
export const FRESH_BYTES = 2 * 1024 * 1024;
/** A folder's notes in one table few enough to be read whole instead of asking the index. */
const FEW_NOTES = 8;
const FEW_BYTES = 64 * 1024;
/** Notes listed for a folder, so the index is asked for their numbers alone. */
const FOLDER_NOTES = 2_000;
/** Parts asked for at a time. */
const OFFERED_FIRST = 2_048;
const OFFERED_MAX = 16_384;
/** Offered notes looked up by number; past it their paths are walked instead. */
const LOOKED_UP = 500;
/** Paths walked at a time. */
const WALK_FIRST = 256;
const WALK_MAX = 2_048;
/** Judged paths a grep keeps before it starts again: each is asked about once, or a few times where notes change. */
const JUDGED_KEPT = 1_000;
/** Work done before other requests are let in, each kind as a share of one turn: `grepHere.js` `GREP_SLICE_NOTES`, `GREP_SLICE_BYTES` and `GREP_JUDGE_ROWS`, and rows of the index. */
const TURN = { notes: 25, bytes: 256 * 1024, judged: 250, walked: 4_096, offered: 16_384 };

const all = (cursor) => cursor.toArray();
const byPath = (a, b) => compareKeys(a.path, b.path);

const namedOnce = new WeakMap();
/** Every name some rule or note's own setting opens something to, once for the rules as they are parsed. */
function namesIn(parsed) {
  let named = namedOnce.get(parsed);
  if (named === undefined) {
    named = new Set(parsed.rules.map((rule) => rule.vis));
    for (const [, visibility] of parsed.overrides) named.add(visibility);
    namedOnce.set(parsed, named);
  }
  return named;
}

/** Which rules the tables were filled by. */
export const rulesStamp = (held) => JSON.stringify([held.accessVersion ?? null, held.etag ?? null]);

/**
 * @param {{sql: object, rows: object, log: ReturnType<typeof import("./changeLog.js").changeLog>, meta: (name: string) => string|null, bytesAt: (key: string, tex: number) => Uint8Array|null, liveAt: (rowId: string) => object|null}} index
 */
export function grepIndexSearch({ sql, rows, log, meta, bytesAt, liveAt }) {
  /** The greps now waiting a turn: for each, the notes whose entry changed meanwhile, with the path each had. */
  const running = new Set();

  return {
    /** `catchUp` is about to change a note's entry: where it was, `null` for a new one, and its number. */
    changing(rowId, path, id) {
      for (const { changed, numbers } of running) {
        if (!changed.has(rowId)) changed.set(rowId, path);
        numbers.add(Number(id));
      }
    },

    /**
     * One page of the matches one reader may see, in path order, or `null` where the index cannot answer: too far
     * behind, or the rules changed. `cursor` is the path to go on after.
     *
     * @param {{plan: {match: string, crosses: boolean}, matcher: object, judge: object, folder: string, exact?: string|null, glob?: ((path: string) => boolean)|null, archive?: boolean, cursor?: string|null, limit: number, maxBytes: number, maxLines: number, bounded?: boolean, yieldTo?: () => Promise<void>}} ask
     */
    async grep(ask) {
      const run = { changed: new Map(), numbers: new Set() };
      running.add(run);
      try {
        return await onePage(ask, run);
      } finally {
        running.delete(run);
      }
    },
  };

  async function onePage({ plan, matcher, judge, folder, exact = null, glob = null, archive = isArchived(`${folder}/x`), cursor = null, limit, maxBytes, maxLines, bounded = true, yieldTo = async () => {} }, run) {
    const held = rows.rules("member");
    const guest = rows.rules("guest");
    if (held === null || judge.clearance === null) return null;
    const stamp = rulesStamp(held);
    const { scope, names } = judge.clearance;
    // The tables are filled by the members' rules, so only for a reader judged by those does a table say what they see.
    const own = judge.parsed === parsedRules(held);
    const named = own ? namesIn(judge.parsed) : null;
    // Every member holds their own handle, whether or not anything is shared with it: what counts is a name in the rules.
    const teamAlone = own && scope !== "private" && ![...names].some((name) => named.has(name)) && ownFoldersOf(names).length === 0;
    const tables = (teamAlone ? [0] : [0, 1]).map((tbl) => tbl + (archive ? 2 : 0));
    /** Whether this reader sees every note of a table, so counting its notes tells them nothing new. */
    const seesAll = (tbl) => own && (scope === "private" ? tbl % 2 === 0 || !named.has(SEALED) : tbl % 2 === 0 && !readsAsGuest(names));

    let spent = 0;
    const judged = new Map();
    /** Whether a path is asked for and may be seen: always before its note is read. */
    const wants = (path) => {
      if (exact !== null ? path !== exact : folder !== "" && !path.startsWith(`${folder}/`)) return false;
      if (isArchived(path) !== archive || (glob !== null && !glob(path))) return false;
      let sees = judged.get(path);
      if (sees === undefined) {
        spent += 1 / TURN.judged;
        if (bounded && judged.size >= JUDGED_KEPT) judged.clear();
        judged.set(path, (sees = judge.sees({ path })));
      }
      return sees;
    };

    const taken = new Map(); // row id: { path, etag, key, lines, encrypted, untrusted }
    const tally = { lines: 0, bytes: 0, read: 0 };
    let last = null; // the path the page has got to
    const take = (rowId, { path, etag, key }, lines, encrypted, bytes = null) => {
      // Told from the text as it is read: a note both moved and renamed says it nowhere else (`privacy/strangerNotes.js`).
      const untrusted = bytes !== null && lines.length > 0 && isCodeResultOf(path, bytes);
      taken.set(rowId, { path, etag, key, lines, encrypted, untrusted });
      tally.lines += lines.length;
    };
    const drop = (rowId) => {
      tally.lines -= taken.get(rowId)?.lines.length ?? 0;
      taken.delete(rowId);
    };
    /**
     * Read one note and keep its matches: whole, or only the parts in `slots`. One with none is forgotten, or a grep of a
     * large folder would keep every note in it: `sync` reads it again if it changes, and then keeps it (`changed`).
     */
    const read = (rowId, note, slots = null, changed = false) => {
      readOne(rowId, note, slots);
      if (bounded && !changed && taken.get(rowId).lines.length === 0 && !taken.get(rowId).encrypted) taken.delete(rowId);
    };
    const readOne = (rowId, note, slots) => {
      const bytes = bytesAt(note.key, note.tex);
      tally.read += 1;
      tally.bytes += bytes?.byteLength ?? 0;
      spent += 1 / TURN.notes + (bytes?.byteLength ?? 0) / TURN.bytes;
      if (bytes === null) return take(rowId, note, [], false);
      const form = note.form === undefined || Number(note.form) === APART ? formOf(bytes) : Number(note.form);
      if (form === ENCRYPTED) return take(rowId, note, [], true);
      if (form === WHOLE) return take(rowId, note, matchingLines(asText(bytes), matcher, maxLines), false, bytes);
      if (form !== PLAIN || slots === null || plan.crosses) return take(rowId, note, matchingLinesOfBytes(bytes, matcher, maxLines), false, bytes);
      const view = viewOf(note.parts);
      const lines = [];
      // One slot stands for every part of the note with the same text.
      for (let n = 0; n < view.length; n += FIELDS) {
        if (slots.includes(view[n + 3])) lines.push(...matchingLinesOfBytes(bytes.subarray(view[n], view[n] + view[n + 1]), matcher, maxLines, view[n + 2]));
      }
      return take(rowId, note, lines.sort((a, b) => a.line - b.line).slice(0, maxLines), false, bytes);
    };

    let waiting = []; // changed notes still to come, in path order
    let started = false;
    const began = new Map(); // row id: the path a changed note had when this grep began
    const past = (path, from) => from === null || compareKeys(path, from) > 0;
    /** The notes changed so far, as they are now; `false` where the index can no longer answer. */
    const sync = () => {
      if (rows.rules("member") !== held || rows.rules("guest") !== guest || meta("rules") !== stamp || log.pending() > FRESH_NOTES) return false;
      log.keysToRows();
      const changed = new Set([...run.changed.keys(), ...log.take(FRESH_NOTES + 1)]);
      if (changed.size > FRESH_NOTES) return false;
      let bytes = 0;
      const now = [];
      waiting = [];
      for (const rowId of changed) {
        const live = liveAt(rowId);
        const entry = all(sql.exec("SELECT id, path FROM ws_grep_notes WHERE row_id = ?", rowId))[0];
        if (entry !== undefined) run.numbers.add(Number(entry.id));
        if (!began.has(rowId)) began.set(rowId, started ? run.changed.get(rowId) ?? entry?.path ?? null : live?.path ?? null);
        const wanted = live !== null && wants(live.path);
        if (wanted && (bytes += live.size) > FRESH_BYTES) return false;
        const was = taken.get(rowId);
        if (was !== undefined && wanted && was.etag === live.etag && was.key === live.key && was.path === live.path) continue;
        drop(rowId);
        if (!wanted) continue;
        if (past(live.path, last ?? cursor)) waiting.push({ rowId, ...live });
        // Behind where this page has got to: part of it, unless it was before the page's start all along.
        else if (past(live.path, cursor) || (began.get(rowId) !== null && past(began.get(rowId), cursor))) now.push({ rowId, ...live });
      }
      started = true;
      waiting.sort(byPath);
      for (const note of now) read(note.rowId, note, null, true);
      return true;
    };
    const turn = async () => {
      if (spent < 1) return true;
      spent = 0;
      await yieldTo();
      return sync();
    };

    if (!sync()) return null;

    // The paths asked for: one, a folder's, or all; `after` a path, or from the first.
    const bounds = exact !== null ? { from: exact, end: " AND path <= ?", to: [exact] } : folder !== "" ? { from: `${folder}/`, end: " AND path < ?", to: [`${folder}0`] } : { from: "", end: "", to: [] };
    const inFolder = exact !== null || folder !== "";
    const start = cursor !== null && compareKeys(cursor, bounds.from) >= 0 ? [cursor, Number.MAX_SAFE_INTEGER] : [bounds.from, -1];
    const listed = (tbl, most) => all(sql.exec(`SELECT id, path, size FROM ws_grep_notes INDEXED BY ws_grep_notes_walk WHERE tbl = ? AND (path, id) > (?, ?)${bounds.end} ORDER BY path, id LIMIT ?`, tbl, ...start, ...bounds.to, most));

    /** The notes offered, by number, with the slots of their parts (a lone one as itself); `null` for every note there is. */
    const offered = plan.match === "" ? null : new Map();
    const few = [];
    const asked = [];
    for (const tbl of tables) {
      const list = inFolder && seesAll(tbl) ? listed(tbl, FEW_NOTES + 1) : null;
      if (list !== null && list.length <= FEW_NOTES && list.reduce((sum, note) => sum + Number(note.size), 0) <= FEW_BYTES) few.push(list);
      else asked.push(tbl);
    }
    if (offered !== null) {
      for (const tbl of asked) {
        let only = null;
        let from = 0;
        let to = Number.MAX_SAFE_INTEGER;
        let most = OFFERED_FIRST;
        for (let page = 0; from < to; page += 1) {
          // As one text and not a row each, which costs several times the search itself.
          const text = all(sql.exec(`SELECT group_concat(part) AS parts FROM (SELECT rowid AS part FROM ${TABLES[tbl]} WHERE ${TABLES[tbl]} MATCH ? AND rowid >= ? AND rowid < ? ORDER BY rowid LIMIT ?)`, plan.match, from, to, most))[0]?.parts ?? null;
          const parts = text === null ? [] : String(text).split(",").map(Number);
          spent += parts.length / TURN.offered;
          for (const part of parts) {
            const id = Math.floor(part / PARTS_PER_NOTE);
            from = Math.max(from, part + 1);
            if (only !== null && !only.has(id)) continue;
            const slots = offered.get(id);
            if (slots === undefined) offered.set(id, bounded ? part % PARTS_PER_NOTE : [part % PARTS_PER_NOTE]);
            else if (typeof slots === "number") offered.set(id, [slots, part % PARTS_PER_NOTE]);
            else slots.push(part % PARTS_PER_NOTE);
          }
          if (parts.length < most) break;
          if (page === 0 && inFolder) {
            const notes = listed(tbl, FOLDER_NOTES + 1);
            spent += notes.length / TURN.walked;
            if (notes.length <= FOLDER_NOTES) {
              only = new Set(notes.map((note) => Number(note.id)));
              let high = -1;
              let low = Number.MAX_SAFE_INTEGER;
              for (const id of only) {
                high = Math.max(high, id);
                low = Math.min(low, id);
              }
              from = Math.max(from, low * PARTS_PER_NOTE);
              to = (high + 1) * PARTS_PER_NOTE;
            }
          }
          if (!(await turn())) return null;
          most = Math.min(OFFERED_MAX, most * 8);
        }
      }
    }

    /** A table's notes in path order, a page at a time, those the index offered alone. */
    const walk = (tbl, partless) => {
      const notes = { page: [], at: 0, done: false, partless, fill };
      let after = start;
      let most = partless ? WALK_MAX : WALK_FIRST;
      function fill() {
        const index = partless ? "ws_grep_notes_partless" : "ws_grep_notes_walk";
        const page = all(sql.exec(`SELECT id, path FROM ws_grep_notes INDEXED BY ${index} WHERE tbl = ?${partless ? " AND form >= 2" : ""} AND (path, id) > (?, ?)${bounds.end} ORDER BY path, id LIMIT ?`, tbl, ...after, ...bounds.to, most));
        spent += page.length / TURN.walked;
        notes.done = page.length < most;
        if (page.length > 0) after = [page.at(-1).path, Number(page.at(-1).id)];
        notes.page = partless || offered === null ? page : page.filter((note) => offered.has(Number(note.id)));
        notes.at = 0;
        most = Math.min(WALK_MAX, most * 4);
      }
      return notes;
    };
    const listOf = (page) => ({ page, at: 0, done: true, partless: false });
    const streams = tables.map((tbl) => walk(tbl, true));
    streams.push(...few.map(listOf));
    if (offered === null || offered.size > LOOKED_UP) streams.push(...asked.map((tbl) => walk(tbl, false)));
    else if (offered.size > 0) {
      const found = all(sql.exec("SELECT id, path FROM ws_grep_notes WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify([...offered.keys()])));
      streams.push(listOf(found.filter((note) => past(note.path, cursor)).sort(byPath)));
    }

    let more = false;
    for (;;) {
      if (!(await turn())) return null;
      const empty = streams.find((stream) => stream.at >= stream.page.length && !stream.done);
      if (empty !== undefined) {
        empty.fill();
        continue;
      }
      let next = null;
      for (const stream of streams) {
        if (stream.at < stream.page.length && (next === null || byPath(stream.page[stream.at], next.page[next.at]) < 0)) next = stream;
      }
      const fresh = waiting.length > 0 && (next === null || byPath(waiting[0], next.page[next.at]) <= 0) ? waiting.shift() : null;
      if (fresh === null && next === null) break;
      const { id, path } = fresh ?? next.page[next.at++];
      if (fresh === null && (run.numbers.has(Number(id)) || !wants(path))) continue;
      // Full, and here is another: a page ends between two paths, as its cursor is one.
      if (last !== null && path !== last && (tally.lines >= limit || tally.bytes >= maxBytes)) {
        more = true;
        break;
      }
      if (fresh !== null) read(fresh.rowId, fresh, null, true);
      else {
        const note = all(sql.exec("SELECT row_id, path, key, tex, etag, form, parts FROM ws_grep_notes WHERE id = ?", id))[0];
        // A note with no parts is taken where those are walked: an encrypted one counted and never read, any other read.
        const form = Number(note.form);
        if (next.partless) form === ENCRYPTED ? take(note.row_id, note, [], true) : read(note.row_id, note);
        else if (form < ENCRYPTED) {
          const slots = offered?.get(Number(id)) ?? null;
          read(note.row_id, note, typeof slots === "number" ? [slots] : slots);
        }
      }
      last = path;
    }

    const kept = [...taken.values()];
    return {
      notes: kept.filter(({ lines }) => lines.length > 0).sort(byPath).map(({ path, lines, untrusted }) => ({ path, found: lines, ...(untrusted ? { untrusted: true } : {}) })),
      read: tally.read,
      encrypted: kept.filter(({ encrypted }) => encrypted).length,
      cursor: more ? last : null,
    };
  }
}
