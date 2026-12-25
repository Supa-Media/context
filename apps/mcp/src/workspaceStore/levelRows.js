/**
 * The files within a few levels of a folder, without reading everything below them (SUPA-203): a listing with a
 * `depth` (`manifest.js`) read every row under the folder and dropped the deep ones, so finding a few dozen bot cards
 * read every note every bot ever wrote (@supa, 2026-12-24: about 6,400 rows for 85 names, on every bot run).
 *
 * The rows are read in path order, a page at a time. Where a page ends inside a subfolder that is too deep, the next
 * one starts past that whole subfolder. A page is small while there is something to jump over and grows while there is
 * not, so a folder that is nearly all kept costs what one walk of it does.
 *
 * Which rows are read turns on the paths alone. Who may see one is the caller's to judge, for every row handed back.
 */

import { FRONT_NOTES } from "../lists/grammar.js";

/** Rows one page reads: few after a jump, more while there is none. */
export const FIRST_ROWS = 4;
export const MOST_ROWS = 1_024;

/** The folder `depth` levels below `prefix` that holds `path`, with its `/`; null where `path` is not that deep. */
export function folderAt(path, prefix, depth) {
  let end = prefix.length - 1;
  for (let level = 0; level < depth; level += 1) {
    end = path.indexOf("/", end + 1);
    if (end === -1) return null;
  }
  return path.slice(0, end + 1);
}

/**
 * Every row within `depth` levels of `prefix` and every front note one level below them (`manifest.js` `withinDepth`),
 * once each and in no order, with some deeper rows a page happened to hold: the caller drops those.
 *
 * @param {(from: string | null, limit: number, fromHere: boolean) => {path: string}[]} page live rows in path order, past `from`, or from it on with `fromHere`
 * @param {(paths: string[]) => {path: string}[]} named the live rows at these paths
 * @param {string} prefix `""` for the root, or a folder with its `/`
 * @param {number} depth 1 is the files directly in the folder
 * @param {string | null} after the cursor: rows at or before it may be left out
 */
export function rowsWithin(page, named, prefix, depth, after = null) {
  const found = [];
  const fronts = [];
  let from = after;
  let fromHere = false;
  let size = FIRST_ROWS;
  for (;;) {
    const rows = page(from, size, fromHere);
    for (const row of rows) found.push(row);
    if (rows.length < size) break;
    const last = rows[rows.length - 1].path;
    const deep = folderAt(last, prefix, depth);
    if (deep === null) {
      from = last;
      fromHere = false;
      size = Math.min(MOST_ROWS, size * 2);
      continue;
    }
    // A subfolder jumped over is still described by its own front notes. One that sorts before the page's last row was
    // read already, or is not there, or is not past the cursor.
    for (const name of FRONT_NOTES) if (deep + name > last) fronts.push(deep + name);
    // Every path under `a/` sorts before `a0`, the byte after "/".
    from = `${deep.slice(0, -1)}0`;
    fromHere = true;
    size = Math.max(FIRST_ROWS, size / 2);
  }
  if (fronts.length > 0) for (const row of named(fronts)) found.push(row);
  return found;
}
