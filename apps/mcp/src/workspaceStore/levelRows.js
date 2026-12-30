/**
 * The files within a few levels of a folder, without reading everything below them (SUPA-203): a listing with a
 * `depth` (`manifest.js`) read every row under the folder and dropped the deep ones, so finding a few dozen bot cards
 * read every note every bot ever wrote (@supa, 2026-12-24: about 6,400 rows for 85 names, on every bot run).
 *
 * The rows are read in path order, a page at a time. Where a page ends inside a subfolder that is too deep, the next
 * one starts past that whole subfolder. A page is small while the jumps skip a lot and grows while they skip little, so
 * a folder that is nearly all kept, or is many small subfolders, costs about what one walk of it does.
 * Where the object holds its file list in memory (`heldFiles.js`), that is walked instead (`listedWithin`).
 *
 * Which rows are read turns on the paths alone. Who may see one is the caller's to judge, for every row handed back.
 */

import { FRONT_NOTES } from "../lists/grammar.js";

/** Rows one page reads: few while jumps skip a lot, more while they skip little. */
export const FIRST_ROWS = 4;
export const MOST_ROWS = 1_024;
/** The rows one more query costs about as much as. A subfolder smaller than this is cheaper read than jumped over. */
export const QUERY_ROWS = 8;
/** A page past this many rows that was worth reading shows the subfolders here are small. */
const PROVEN_ROWS = 32;
/** Files of a subfolder stepped through in the held list before its end is searched for. */
const STEPS = 16;

/** The folder `depth` levels below `prefix` that holds `path`, with its `/`; null where `path` is not that deep. */
export function folderAt(path, prefix, depth) {
  let end = prefix.length - 1;
  for (let level = 0; level < depth; level += 1) {
    end = path.indexOf("/", end + 1);
    if (end === -1) return null;
  }
  return path.slice(0, end + 1);
}

/** How many files within the levels, and subfolders too deep, a page of rows in path order holds. */
function namesIn(rows, prefix, depth) {
  let names = 0;
  let inside = null;
  for (const { path } of rows) {
    if (inside !== null && path.startsWith(inside)) continue;
    inside = folderAt(path, prefix, depth);
    names += 1;
  }
  return names;
}

/**
 * Every row within `depth` levels of `prefix` and every front note one level below them (`manifest.js` `withinDepth`),
 * once each and in no order, with some deeper rows a page happened to hold: the caller drops those.
 *
 * @param {(from: string | null, limit: number, fromHere: boolean) => {path: string}[]} page live rows in path order, past `from`, or from it on with `fromHere`
 * @param {(paths: string[], limit: number) => {path: string}[]} named the live rows at these paths
 * @param {string} prefix `""` for the root, or a folder with its `/`
 * @param {number} depth 1 is the files directly in the folder
 * @param {string | null} after the cursor: rows at or before it may be left out
 * @param {number} budget Raw rows and extra front probes. Return null on overflow, never a partial list.
 */
export function rowsWithin(page, named, prefix, depth, after = null, budget = Infinity) {
  const found = [];
  const fronts = [];
  let from = after;
  let fromHere = false;
  let size = FIRST_ROWS;
  let wait = 0;
  let patience = 1;
  for (;;) {
    // Reserve the named lookups and ask for at most one sentinel row.
    const left = budget - found.length - fronts.length;
    if (left < 0) return null;
    const rows = page(from, Math.min(size, left + 1), fromHere);
    if (rows.length > left) return null;
    for (const row of rows) found.push(row);
    if (rows.length < size) break;
    const last = rows[rows.length - 1].path;
    const deep = folderAt(last, prefix, depth);
    const names = namesIn(rows, prefix, depth);
    if (names * QUERY_ROWS < rows.length) {
      // Big subfolders: start small again, and wait twice as long each time before trying bigger pages.
      size = FIRST_ROWS;
      wait = patience;
      patience *= 2;
    } else if (wait > 0 && names < rows.length) {
      wait -= 1;
    } else {
      // Small subfolders, or files kept: a bigger page costs less than the queries it saves.
      if (size > PROVEN_ROWS) patience = 1;
      size = Math.min(MOST_ROWS, size * 2);
    }
    if (deep === null) {
      from = last;
      fromHere = false;
      continue;
    }
    // A subfolder jumped over is still described by its own front notes. One that sorts before the page's last row was
    // read already, or is not there, or is not past the cursor.
    for (const name of FRONT_NOTES) if (deep + name > last) fronts.push(deep + name);
    // Every path under `a/` sorts before `a0`, the byte after "/".
    from = `${deep.slice(0, -1)}0`;
    fromHere = true;
  }
  const batch = Number.isFinite(budget) ? 128 : Infinity;
  for (let i = 0; i < fronts.length; i += batch) {
    const left = budget - found.length;
    const extra = named(fronts.slice(i, i + batch), Number.isFinite(left) ? left + 1 : -1);
    if (extra.length > left) return null;
    for (const row of extra) found.push(row);
  }
  return found;
}

/**
 * The same rows out of a list held in path order (`heldFiles.js`), from `start` up to `end`, and none deeper. A
 * subfolder that is too deep is stepped through while it is small, and past that its end is searched for.
 *
 * @param {{path: string}[]} files
 * @param {number} start
 * @param {number} end
 * @param {string} prefix
 * @param {number} depth
 * @param {(files: {path: string}[], path: string, after: boolean, low: number, high: number) => number} placeOf the first place at or after a path
 */
export function listedWithin(files, start, end, prefix, depth, placeOf) {
  const found = [];
  let at = start;
  while (at < end) {
    const deep = folderAt(files[at].path, prefix, depth);
    if (deep === null) {
      found.push(files[at]);
      at += 1;
      continue;
    }
    const near = Math.min(end, at + STEPS);
    let past = at;
    while (past < near && files[past].path.startsWith(deep)) {
      if (FRONT_NOTES.includes(files[past].path.slice(deep.length))) found.push(files[past]);
      past += 1;
    }
    if (past === near && past < end && files[past].path.startsWith(deep)) {
      // The end is looked for in strides that double, so a search stays near its own subfolder in a long list.
      let stride = STEPS;
      while (past + stride < end && files[past + stride].path.startsWith(deep)) stride *= 2;
      const close = placeOf(files, `${deep.slice(0, -1)}0`, false, past, Math.min(end, past + stride));
      for (const name of FRONT_NOTES) {
        for (let place = placeOf(files, deep + name, false, past, close); place < close && files[place].path === deep + name; place += 1) found.push(files[place]);
      }
      past = close;
    }
    at = past;
  }
  return found;
}
