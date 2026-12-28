/**
 * What changed in a workspace's tree since an app last asked (`ws.rows.tree` with `since`, `manifest.js`), so an open
 * app is sent the files that changed instead of the whole list again (@supa, 2026-12-24: the whole list, about 15,250
 * files, was 18 to 30% of the object's computing).
 *
 * Kept in the object's memory only: a restart forgets it, and an app holding a marker takes one whole list. It holds
 * paths and places, never what a row says: each answer looks the paths up as they are now and judges them then.
 *
 * - **Paths**, each at the place of its last change. Rows report themselves (`rows.js` `originate`, `put`, `remove`),
 *   and a notice (`noticed`) adds the changes the object's own tree ops made. A push's notice adds nothing: it names
 *   paths as they were sent, and an old push sends a name the object has since moved a private note from.
 * - **Folders that appeared or emptied.** A folder is drawn while any file is under it, hidden ones included
 *   (`treePage`), so only its first file and its last one say anything. A save in a folder is never noted against it:
 *   naming the folder would tell a reader that something they may not see had changed there.
 * - **Markers**: a random code per reader and place. The code says nothing: a counted one would tell a reader how many
 *   hidden files had been saved. Everything a marker stands for stays here.
 *
 * Anything that changes more than a list of paths can say starts the list again (`restart`): new rules, a whole copy,
 * a folder that moved or was trashed, a change nobody described, a failure while recording, a transaction that rolled
 * back what had been recorded. The reader's rules are
 * compared on every ask as well, so rules rewritten without a notice do the same. That is what keeps a path hidden
 * once its private rule has left it: no path recorded under other rules is ever judged by these.
 */

import { FILE_SHAPES } from "./rows.js";

/** Changed paths kept, and folder changes kept, oldest dropped first. A marker older than a dropped one is refused. */
export const MAX_PATHS = 5_000;
/** Markers kept, oldest dropped first. */
export const MAX_MARKERS = 5_000;
/** Changed files one answer carries; more is a whole list. Counted over what the reader may see, and only that. */
export const MAX_ANSWER_PATHS = 1_000;
/** Files one change may bring into a folder before the list starts again rather than being looked through. */
const MAX_BATCH = 1_000;

/** The marker's first letters: never `nodes:`, which an app reads as a cursor to walk whole once a day, not hourly. */
export const MARKER_PREFIX = "object:";
export const MARKER = /^object:[A-Za-z0-9-]{16,64}$/;

const foldersAbove = (path) => {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, at) => parts.slice(0, parts.length - at).join("/"));
};

/**
 * @param {ReturnType<import("./rows.js").workspaceRows>} rows
 * @param {{mint?: () => string}} options
 */
export function treeChanges(rows, { mint = () => `${MARKER_PREFIX}${crypto.randomUUID()}` } = {}) {
  let place = 0;
  /** Changes at or before this place may have been dropped: a marker from before it cannot be answered. */
  let droppedTo = 0;
  /** Why the list last started again: a short code for the gateway's log. */
  let because = "restart";
  /** path → the place of its last change, oldest first. */
  let paths = new Map();
  /** Folders that appeared or emptied, in order. */
  let folders = [];
  /** marker → its place and its reader, oldest first. */
  let markers = new Map();
  /** Each reader once, however many markers they hold: `{key, held}`. */
  let readers = new Map();
  /** The rules each audience's markers were given under: the object `rows.rules` answers until their text changes. */
  let rules = new Map();

  function restart(reason) {
    place += 1;
    droppedTo = place;
    because = reason;
    paths = new Map();
    folders = [];
    markers = new Map();
    readers = new Map();
    rules = new Map();
  }

  function touch(path) {
    place += 1;
    paths.delete(path);
    paths.set(path, place);
    if (paths.size > MAX_PATHS) {
      const [oldest, at] = paths.entries().next().value;
      paths.delete(oldest);
      droppedTo = Math.max(droppedTo, at);
    }
  }

  function folderIs(folder, exists) {
    place += 1;
    folders.push({ folder, exists, at: place });
    if (folders.length > MAX_PATHS) droppedTo = Math.max(droppedTo, folders.shift().at);
  }

  /**
   * Note each folder above `path` that holds nothing but what just came: nothing was under it before. One that also
   * held a file of `left` was there already, and so was every folder above it: a rename inside it says nothing.
   */
  function appeared(path, came, left) {
    for (const folder of foldersAbove(path)) {
      if (left.some((from) => from.startsWith(`${folder}/`))) return;
      const under = rows.filesUnder(`${folder}/`, null, came.size + 1, FILE_SHAPES.PATHS);
      if (under.some((row) => !came.has(row.path))) return;
      if (under.length > 0) folderIs(folder, true);
    }
  }

  /** Note each folder above `path` that holds nothing now. */
  function emptied(path) {
    for (const folder of foldersAbove(path)) {
      if (rows.filesUnder(`${folder}/`, null, 1, FILE_SHAPES.PATHS).length > 0) return;
      folderIs(folder, false);
    }
  }

  function moved(left, came) {
    if (came.size > MAX_BATCH) return restart("batch");
    for (const path of left) touch(path);
    for (const path of came) touch(path);
    for (const path of left) emptied(path);
    const noted = new Set();
    for (const path of came) {
      const parent = foldersAbove(path)[0];
      // Files that came together into one folder ask the same question of it.
      if (parent === undefined || noted.has(parent)) continue;
      noted.add(parent);
      appeared(path, came, left);
    }
  }

  /** Run one record; a failure starts the list again, and is never the write's. */
  function recording(work) {
    try {
      work();
    } catch {
      restart("failed");
    }
  }

  /** The reader a judgment is for, once: its scope, names and audience as the object worked them out. */
  function readerOf(judge, audience) {
    const key = JSON.stringify([audience, judge.clearance.scope, [...judge.clearance.names].sort()]);
    return readers.get(key) ?? { key, held: 0 };
  }

  /** Whether the held rules are the ones this list was kept under; where they are not, it starts again. */
  function sameRules(audience) {
    const held = rows.rules(audience);
    const before = rules.get(audience);
    if (before !== undefined && before !== held) restart("rules");
    rules.set(audience, held);
    return before === undefined || before === held;
  }

  function hold(marker, reader, at) {
    if (!readers.has(reader.key)) readers.set(reader.key, reader);
    reader.held += 1;
    markers.set(marker, { reader, at });
    if (markers.size > MAX_MARKERS) {
      const [oldest, entry] = markers.entries().next().value;
      markers.delete(oldest);
      entry.reader.held -= 1;
      if (entry.reader.held === 0) readers.delete(entry.reader.key);
    }
    return marker;
  }

  return {
    /**
     * One row's write (`rows.js`): the live path and kind it had, and has (`null` for none). A folder's own row draws
     * nothing, so only a folder that took another path, carrying what is under it, matters.
     */
    row(before, after) {
      recording(() => {
        const kind = after?.kind ?? before?.kind;
        if (before && after && before.kind !== after.kind) return restart("kind");
        if (kind === "folder") {
          if (before && after && before.path !== after.path) restart("folder");
          return;
        }
        if (before && after && before.path === after.path) return touch(after.path);
        moved(before ? [before.path] : [], new Set(after ? [after.path] : []));
      });
    },

    /**
     * The object's `onTreeChange`, before any other watcher. `moves` are the files the object's own op moved or made
     * (`serveWrites.js` `movesOfChange`): `null` where it cannot say. A notice with no `moves` is a push's, whose rows
     * have reported themselves. A path it names that none did is one the object did not take (an older row, a name it
     * has moved on from) or a folder's own: recording it told a reader a private note's old name.
     */
    noticed(change) {
      recording(() => {
        if (change?.rules === true) return restart("rules");
        if (!Array.isArray(change?.paths)) return restart("whole");
        if (change.moves === undefined) return;
        if (change.moves === null || change.moves.some((move) => move.kind !== "file")) return restart("folder");
        moved(change.moves.flatMap((move) => (move.from ? [move.from] : [])), new Set(change.moves.flatMap((move) => (move.to ? [move.to] : []))));
      });
    },

    /**
     * One storage transaction (`transact(work)`). Rolled back after anything was recorded, the list starts again: what
     * it recorded never happened, and its rules, which said who may see it, went with it.
     */
    during(transact, work) {
      const from = place;
      try {
        return transact(work);
      } catch (error) {
        if (place !== from) restart("undone");
        throw error;
      }
    },

    /** A marker for the place the list is at, for the first page of a whole list; `null` for a reader given none. */
    mark(judge, audience) {
      if (judge.clearance === null) return null;
      sameRules(audience);
      return hold(mint(), readerOf(judge, audience), place);
    },

    /**
     * What `marker`'s reader has not been told: `{paths, folders, settle}`, or `{full: reason}` for a whole list.
     * `folders` are those that changed between being there and not, with which they are now. `settle(told)` answers the
     * marker to hand back: a new one where the reader is told something, and the same one, moved on, where not, so
     * an answer after only hidden changes is the answer after none.
     */
    since(marker, judge, audience) {
      if (!sameRules(audience)) return { full: "rules" };
      const held = markers.get(marker);
      if (held === undefined) return { full: because };
      if (held.reader.key !== readerOf(judge, audience).key) return { full: "reader" };
      if (held.at < droppedTo) return { full: "trimmed" };
      const changed = [];
      for (const [path, at] of paths) if (at > held.at) changed.push(path);
      const first = new Map();
      for (const { folder, exists, at } of folders) if (at > held.at && !first.has(folder)) first.set(folder, exists);
      const turned = [];
      for (const [folder, exists] of first) {
        const now = rows.filesUnder(`${folder}/`, null, 1, FILE_SHAPES.PATHS).length > 0;
        // Its first change since says what it was before; the same now is no change to tell.
        if (now === exists) turned.push({ path: folder, exists: now });
      }
      const settle = (told) => {
        if (told) return hold(mint(), held.reader, place);
        held.at = place;
        return marker;
      };
      return { paths: changed, folders: turned, settle };
    },

    /** Counts, for tests and a memory check. */
    sizes: () => ({ paths: paths.size, folders: folders.length, markers: markers.size, readers: readers.size }),
  };
}
