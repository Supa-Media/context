/**
 * Rows this object and the control plane have at different paths, and paths two rows share (`docs/decisions/
 * storage-and-credentials/object-row-writes.md`, "Keeping a push in step with the object").
 *
 * One record a row: `path`, where the control plane has it, and `here`, where this object had it at the last answer.
 * It is made when the control plane does not take a move, and ends when it takes one of that row, when a push read since
 * names the row where this object has it, or when the control plane has the row no more. A folder a move leaves empty is
 * gone here alone, and is the same row once its name is used again, so its record waits. Where the control plane may have
 * another folder at the name one of those has here, a row it names there is on record too, at that one path (`doubted`):
 * what is in the two is told apart when either moves. `stopped`: the control plane keeps no copy for now and
 * the object alone decides, so the record counts only under rules that came without a set.
 *
 * Pure over a `sql` with the Durable Object's shape, as `rows.js` is.
 */

import { hasTable } from "./hasTable.js";

const SCHEMA = `CREATE TABLE IF NOT EXISTS ws_apart (id TEXT PRIMARY KEY, path TEXT NOT NULL, here TEXT NOT NULL, stopped INTEGER NOT NULL, at INTEGER NOT NULL)`;

/** The control plane's word for a change it leaves to this object (`treeCopyStop.ts` `TREE_COPY_STOPPED`). */
const STOPPED = "stopped";
/** How far the control plane's clock may run ahead of this object's, as a mark allows (`marks.js`). */
const CLOCK_MARGIN_MS = 2000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const within = (path, folder) => path.startsWith(`${folder}/`);
const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
/** `path` after `from` moved to `to`. */
const carried = (path, from, to) => (under(path, from) ? `${to}${path.slice(from.length)}` : path);
/** Where the row `id`, now at `path`, stood before the moves `later`. */
const stoodAt = (id, path, later) => later.reduceRight((place, move) => (move.id === id || move.kind === "folder" ? carried(place, move.to, move.from) : place), path);
const keyOf = (kind, path) => `${kind}:${path}`;

/** The name what is at `path` in the trash was trashed from, or null for a path outside it. */
export const trashedName = (path) => /^\.context\/trash\/[^/]+\/(.+)$/.exec(path)?.[1] ?? null;

export function apartRows(sql) {
  sql.exec(SCHEMA);
  // full-scan-ok: one row for each the control plane has elsewhere: few, and none as a rule. Joined first (CROSS) below.
  const records = () => all(sql.exec("SELECT id, path, here, stopped, at FROM ws_apart"));
  const recordOf = (id) => all(sql.exec("SELECT id, path, here, stopped, at FROM ws_apart WHERE id = ?", id))[0] ?? null;
  const forget = (id) => sql.exec("DELETE FROM ws_apart WHERE id = ?", id);
  const liveAt = (id) => all(sql.exec("SELECT path FROM ws_rows WHERE id = ? AND gone = 0", id))[0]?.path ?? null;
  /** Where a row gone here was. */
  const goneAt = (id) => all(sql.exec("SELECT path FROM ws_rows WHERE id = ? AND gone = 1", id))[0]?.path ?? null;
  /** Every record's `field` (`path` or `here`) at or under `from`, carried to `to`, but those `stays` names. */
  const carry = (field, from, to, stays = () => false) => {
    for (const record of records()) {
      if (stays(record)) continue;
      const next = carried(record[field], from, to);
      if (next !== record[field]) sql.exec(`UPDATE ws_apart SET ${field} = ? WHERE id = ?`, next, record.id);
    }
  };
  /** The records of what the two have in two places. One at a single path has a record of its own for each row in it. */
  const parted = () => records().filter((record) => record.path !== record.here);
  /** Where the control plane has what this object had at `path`: in a folder it has elsewhere, that folder's own place. */
  const thereOf = (path) => {
    const over = parted().filter((record) => within(path, record.here)).sort((a, b) => b.here.length - a.here.length)[0];
    return over === undefined ? path : carried(path, over.here, over.path);
  };
  const put = (id, path, here, at, stopped = 0) => sql.exec("INSERT OR REPLACE INTO ws_apart (id, path, here, stopped, at) VALUES (?, ?, ?, ?, ?)", id, path, here, stopped, at);
  let queued = false;
  /** The moves the control plane has not answered, oldest first: `[{id, kind, from, to}]`. */
  const waiting = () => {
    queued ||= hasTable(sql, "ws_mirror");
    // full-scan-ok: the queue holds only what the mirror has not taken yet, and every queued move is wanted.
    return queued ? all(sql.exec("SELECT change FROM ws_mirror WHERE json_extract(change, '$.op') = 'tree' ORDER BY seq")).flatMap((row) => JSON.parse(row.change).record?.moves ?? []) : [];
  };
  /** The folders the control plane has elsewhere: `[{id, path, here, at}]`. */
  const foldersAway = () => {
    if (!apart.any()) return [];
    // full-scan-ok: one row for each the control plane has elsewhere: few, and none as a rule.
    return all(sql.exec("SELECT a.id, a.path, a.here, a.at FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id AND r.kind = 'folder' WHERE a.path <> a.here"));
  };
  /**
   * Whether a row at `path` may be in one folder here and another there, the two at one name: `(id, path, readAt) => bool`,
   * for the folders away now and those `moves` would put elsewhere. A push read before a record was made says nothing of it.
   */
  const doubted = (moves) => {
    const away = foldersAway();
    const going = moves.filter((move) => move.kind === "folder");
    return (id, path, readAt = Infinity) =>
      away.some((record) => record.id !== id && within(path, record.here) && readAt - CLOCK_MARGIN_MS >= Number(record.at)) || going.some((move) => move.id !== id && within(path, move.to));
  };
  /** Forgets the rows both sides have at one path, with no folder in `doubt` over them. */
  const settle = (doubt) => {
    if (!apart.any()) return;
    // full-scan-ok: one row for each the control plane has elsewhere: few, and none as a rule.
    for (const { id, path } of all(sql.exec("SELECT a.id, a.path FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id AND r.gone = 0 AND r.path = a.path WHERE a.path = a.here"))) if (!doubt(id, path)) forget(id);
  };
  /**
   * Puts on record, at the control plane's `path`, what was in a folder at `to` before the moves `later`, as in `name`:
   * all but what is on record already, and what was in a folder in it that has another place, which speaks for its own.
   */
  const claim = (path, name, to, later, now) => {
    const inner = parted().filter((record) => within(record.here, name));
    const at = later.reduce((place, move) => carried(place, move.from, move.to), to);
    const rows = new Map(all(sql.exec("SELECT id, path FROM ws_rows WHERE gone = 0 AND path >= ? || '/' AND path < ? || '0'", at, at)).map((row) => [row.id, row.path]));
    for (const { id } of later) if (liveAt(id) !== null) rows.set(id, liveAt(id));
    for (const [id, live] of rows) {
      const stood = stoodAt(id, live, later);
      const rest = stood.slice(to.length);
      if (!within(stood, to) || recordOf(id) !== null || inner.some((record) => within(`${name}${rest}`, record.here))) continue;
      put(id, `${path}${rest}`, `${name}${rest}`, now);
    }
  };

  const apart = {
    // full-scan-ok: one row for each the control plane has elsewhere: few, and none as a rule.
    any: () => all(sql.exec("SELECT 1 AS one FROM ws_apart LIMIT 1")).length > 0,

    /**
     * What the control plane said of queued changes, in the order they were made: `[{change, taken, reason?}]`. Inside
     * the transaction that takes them off the queue.
     */
    answered(answers, now) {
      // It keeps its copy again: what it left to this object meanwhile it never took.
      // full-scan-ok: one row for each the control plane has elsewhere: few, and none as a rule.
      if (answers.some(({ taken, reason }) => taken || reason !== STOPPED)) sql.exec("UPDATE ws_apart SET stopped = 0 WHERE stopped = 1");
      const moves = waiting();
      const same = (a) => (b) => a.id === b.id && a.from === b.from && a.to === b.to;
      /** Named by a change the control plane took: that is where it has the row. */
      const placed = (id, path) => id !== undefined && path !== undefined && doubted(moves)(id, path) && put(id, path, path, now);
      let next = 0;
      for (const { change, taken, reason } of answers) {
        if (change.op === "adopt" && taken) placed(change.record?.objectId, change.record?.path);
        if (change.op !== "tree") continue;
        for (const move of change.record?.moves ?? []) {
          const { id, kind, from, to } = move;
          next = Math.max(next, moves.findIndex((each, index) => index >= next && same(move)(each)) + 1);
          const later = apart.any() ? moves.slice(next) : [];
          // Another folder has this name here and not there. This object moved what was in both, and what is not on record
          // was in the other. One gone here has nothing left in it.
          const away = foldersAway().filter((record) => record.id !== id);
          const other = away.find((record) => record.here === from && liveAt(record.id) !== null);
          if (other !== undefined) claim(other.path, from, to, later, now);
          // So too where this folder is on record at the name itself, and another at it is in a folder with another place.
          const own = recordOf(id);
          if (kind === "folder" && own !== null && own.path === from && thereOf(from) !== from) claim(thereOf(from), from, to, later, now);
          // One gone here had the name it goes to, or it is taken into one: what is in it is not that one's.
          const used = kind === "folder" && (away.some((record) => record.here === to) || (taken && doubted(moves)(id, to)));
          if (taken) {
            forget(id);
            carry("path", from, to);
          } else {
            // The first path stands: the control plane has not moved the row since.
            const stopped = reason === STOPPED ? 1 : 0;
            sql.exec("INSERT INTO ws_apart (id, path, here, stopped, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET stopped = MIN(stopped, excluded.stopped), at = CASE WHEN path = here THEN excluded.at ELSE at END", id, thereOf(from), from, stopped, now);
          }
          // One gone from the name before this move is not in it, nor is one still there: of two at a name, one is moved.
          const at = later.reduce((place, each) => carried(place, each.from, each.to), to);
          const left = (row) => (liveAt(row) !== null ? stoodAt(row, liveAt(row), later) === from : goneAt(row) !== null && goneAt(row) !== at);
          carry("here", from, to, (record) => record.id !== id && record.here === from && left(record.id));
          if (used) claim(taken ? to : recordOf(id).path, to, to, later, now);
          if (taken) placed(id, to);
        }
        if (taken) for (const { id, path } of change.record?.folders ?? []) {
          // One it had elsewhere is moved there, with what is in it (`mirrorTree.ts` `writeFolder`).
          const held = recordOf(id);
          if (held !== null && held.path !== path) {
            forget(id);
            carry("path", held.path, path);
            // What this object has there still, in no folder with another place, went too.
            if (!parted().some((record) => under(held.path, record.here))) claim(path, held.path, held.path, moves.slice(next), now);
          }
          placed(id, path);
        }
        for (const { id } of change.record?.removed ?? []) {
          if (liveAt(id) !== null) continue;
          if (taken) forget(id);
          // One a move not taken left empty is gone here alone: the control plane has it, and may move it yet.
          else if (change.record.moves?.length > 0 && goneAt(id) !== null && recordOf(id) === null) put(id, thereOf(goneAt(id)), goneAt(id), now, reason === STOPPED ? 1 : 0);
        }
      }
      const told = answers.flatMap(({ change }) => (change.op === "tree" ? (change.record?.moves ?? []) : []));
      settle(doubted(moves.filter((move) => !told.some(same(move)))));
    },

    /** The rows `ids` the control plane says it removed. After they are removed here. */
    removed(ids) {
      if (apart.any()) for (const id of ids) if (liveAt(id) === null) forget(id);
    },

    /** The paths the rows `ids` have now, for `pushed` once the push's rows are kept. Null with no record to settle or make. */
    before(ids) {
      return apart.any() || waiting().some((move) => move.kind === "folder") ? new Map(ids.map((id) => [id, liveAt(id)])) : null;
    },

    /** The control plane's own word on where its rows are, from a push read at `readAt`: `rows` (`[{id, kind, path}]`), kept or not. */
    pushed(rows, readAt, before = new Map()) {
      const moves = waiting();
      const doubt = doubted(moves);
      for (const { id, kind, path } of rows) {
        const record = recordOf(id);
        const live = liveAt(id);
        const was = before.get(id) ?? null;
        if (was !== null && live !== null && live !== was) carry("here", was, live);
        if (record === null) {
          // A folder it moved itself, taken here: what it has under it went along.
          if (kind === "folder" && was !== null && was !== path && live === path) carry("path", was, path);
          if (live === path && doubt(id, path, readAt)) put(id, path, path, readAt - CLOCK_MARGIN_MS);
          continue;
        }
        if (readAt - CLOCK_MARGIN_MS < Number(record.at)) continue;
        if (kind === "folder") carry("path", record.path, path);
        if (live === path && !doubt(id, path)) forget(id);
        else sql.exec("UPDATE ws_apart SET path = ? WHERE id = ?", path, id);
      }
      settle(doubted(moves));
    },

    /** As `pushed`, for the rows a push's access set names (`[{token, kind, path}]`). */
    pushedSet(named, readAt) {
      if (!apart.any()) return;
      const paths = new Map(named.map((row) => [keyOf(row.kind, row.token), row.path]));
      // full-scan-ok: one row for each the control plane has elsewhere: few, and none as a rule.
      const rows = all(sql.exec("SELECT r.id, r.kind, COALESCE(r.note_id, r.id) AS token FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id"));
      apart.pushed(rows.flatMap((row) => (paths.has(keyOf(row.kind, row.token)) ? [{ ...row, path: paths.get(keyOf(row.kind, row.token)) }] : [])), readAt);
    },

    /**
     * The rows in two places: `[{token, kind, live, there, twin, stopped}]`. `there`: the control plane's path, as it
     * names it; `twin`: the same place as this object names it, for its own rules.
     */
    list: () => apart.held().filter((row) => row.live !== row.there),

    /** Where the control plane has the folders gone here alone, but for those left to this object: `[{token, there}]`. */
    gone: () =>
      // full-scan-ok: one row for each the control plane has elsewhere: few, and none as a rule.
      all(sql.exec("SELECT a.path AS there, COALESCE(r.note_id, r.id) AS token FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id AND r.gone = 1 AND r.kind = 'folder' WHERE a.stopped = 0")),

    /** As `list`, with those the two have at one path, which may be in one folder here and another there. */
    held() {
      const rows = all(
        // full-scan-ok: one row for each the control plane has elsewhere: few, and none as a rule.
        sql.exec("SELECT a.id, a.path, a.stopped, r.path AS live, r.kind, COALESCE(r.note_id, r.id) AS token FROM ws_apart a CROSS JOIN ws_rows r ON r.id = a.id AND r.gone = 0"),
      );
      if (rows.length === 0) return [];
      const moves = waiting();
      const folders = rows.filter((row) => row.kind === "folder");
      const twinOf = (row) => {
        const over = folders.filter((other) => other.id !== row.id && row.path.startsWith(`${other.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
        if (over !== undefined) return carried(row.path, over.path, over.live);
        return moves.filter((move) => move.id !== row.id).reduce((path, move) => carried(path, move.from, move.to), row.path);
      };
      return rows.map((row) => ({ token: row.token, kind: row.kind, live: row.live, there: row.path, twin: twinOf(row), stopped: Number(row.stopped) === 1 }));
    },
  };
  return apart;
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
export function foldersElsewhere(rows, apart, pathOf = (row) => row.path, sentOf = (row) => row.sentAt ?? row.path) {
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

/**
 * Rules as the control plane sent them (`{folders, notes}`), with what they say of a row where it has it (`apart`, each
 * with `theres`, the paths they may name it at, its own first) said where this object has it too, a folder's also at
 * the control plane's place as this object names it (`twin`), and a path two rows share (`shared`) read by its folder as
 * well: the narrowest of each. It is written down even where a folder above says the same: `pushBehind.js` may yet open
 * a folder between them. One the rules sent do not name has no setting of its own, so it is no wider than the nearest
 * folder above it comes to be.
 */
export function settledRules(sent, { apart, shared, narrower }) {
  const named = { folder: new Map(sent.folders.map((entry) => [entry.prefix, entry.visibility])), file: new Map(sent.notes.map((entry) => [entry.path, entry.visibility])) };
  const over = (path) => {
    for (let folder = parentOf(path); folder !== ""; folder = parentOf(folder)) if (named.folder.has(folder)) return named.folder.get(folder);
    const name = trashedName(path);
    return name === null ? undefined : (named.file.get(name) ?? named.folder.get(name) ?? over(name));
  };
  const says = (kind, path) => named[kind].get(path) ?? over(path);
  const out = { folder: new Map(named.folder), file: new Map(named.file) };
  const close = (kind, path, others) => {
    out[kind].set(path, others.reduce((a, b) => narrower(a, b), out[kind].get(path) ?? says(kind, path) ?? "private"));
  };
  const follows = new Map();
  const places = apart.flatMap((row) => (row.kind === "folder" ? [...new Set([row.live, row.twin])] : [row.live]).map((live) => ({ ...row, live })));
  for (const { kind, live, theres } of places) {
    const below = new Map([[keyOf(kind, live), [kind, ""]]]);
    if (kind === "folder") {
      for (const each of ["folder", "file"]) for (const path of named[each].keys()) for (const root of [live, ...theres]) {
        if (path.startsWith(`${root}/`)) below.set(keyOf(each, `${live}${path.slice(root.length)}`), [each, path.slice(root.length)]);
      }
    }
    for (const [each, rest] of below.values()) {
      const [first, ...older] = theres.map((path) => says(each, `${path}${rest}`));
      close(each, `${live}${rest}`, [first ?? "private", ...older.filter((visibility) => visibility !== undefined)]);
      if (!named[each].has(`${theres[0]}${rest}`)) follows.set(keyOf(each, `${live}${rest}`), [each, `${live}${rest}`]);
    }
  }
  for (const { kind, path } of shared) {
    close(kind, path, [over(path) ?? "private"]);
    follows.set(keyOf(kind, path), [kind, path]);
  }
  const above = (path) => {
    for (let folder = parentOf(path); folder !== ""; folder = parentOf(folder)) if (out.folder.has(folder)) return out.folder.get(folder);
    return undefined;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const [kind, path] of follows.values()) {
      const now = out[kind].get(path);
      const next = narrower(now, above(path) ?? now);
      if (next !== now) changed = out[kind].set(path, next) !== undefined;
    }
  }
  return { ...sent, folders: [...out.folder].map(([prefix, visibility]) => ({ prefix, visibility })), notes: [...out.file].map(([path, visibility]) => ({ path, visibility })) };
}
