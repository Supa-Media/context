/**
 * Walking the mail rows for Agent Mail's reads (`reads.js`, `asks.js`, `search.js`; SUPA-292):
 * newest first, a page at a time, over an index, with every row judged for the reader before it counts for anything.
 *
 * A walk reads `PAGE + 1` rows at a time and stops as soon as the page is full, so a page costs about the rows it shows.
 * A note the reader may not see is stepped over as if it were not there: the walk goes on until the page is full or the
 * index ends, so a short page always means the end, and `next` always names a row the reader was shown.
 */

import { PAGE } from "./schema.js";

export const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** After everything, for a first page: every time and id sorts before it. */
export const START = Object.freeze({ at: Number.MAX_SAFE_INTEGER, id: "\u{10FFFF}" });

/** A cursor as a caller carries it: the last shown item's time and id, and what else its read pins. */
export const nextOf = (at, id, extra = {}) => JSON.stringify({ at, id, ...extra });

/** A cursor read back: `START` for none, or null for one no read here made. */
export function cursorOf(next) {
  if (next === undefined || next === null) return START;
  if (typeof next !== "string" || next.length > 400) return null;
  try {
    const read = JSON.parse(next);
    return read !== null && typeof read === "object" && Number.isSafeInteger(read.at) && typeof read.id === "string" ? read : null;
  } catch {
    return null;
  }
}

/** Newest first: a later time, then a later id. */
export const newer = (a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * One index walked from `from`, newest first. `read(cursor, limit)` answers the rows strictly after the cursor, each
 * with its `at` and `id`.
 */
export function* walk(read, from, batch = PAGE + 1) {
  let cursor = from;
  for (let size = batch; ; size = PAGE + 1) {
    const rows = read(cursor, size);
    yield* rows;
    if (rows.length < size) return;
    cursor = rows[rows.length - 1];
  }
}

/** The first batch each of `count` walks read as one: together about a page, never a page each. */
export const shareOf = (count) => Math.max(8, Math.ceil((PAGE + 1) / Math.max(1, count)));

/** Several walks as one, newest first. */
export function* merged(walks) {
  const heads = [];
  for (const each of walks) {
    const { value, done } = each.next();
    if (!done) heads.push({ each, value });
  }
  while (heads.length > 0) {
    let first = 0;
    for (let index = 1; index < heads.length; index += 1) if (newer(heads[index].value, heads[first].value) < 0) first = index;
    const head = heads[first];
    yield head.value;
    const { value, done } = head.each.next();
    if (done) heads.splice(first, 1);
    else head.value = value;
  }
}

/** The first page of what `keep` lets through (it answers the item, or null to step over), and the row it ended on. */
export function pageOf(rows, keep, size = PAGE) {
  const items = [];
  let last = null;
  for (const row of rows) {
    const item = keep(row);
    if (item === null) continue;
    // One more was found than the page holds: there is a next page.
    if (items.length === size) return { items, last, more: true };
    items.push(item);
    last = row;
  }
  return { items, last, more: false };
}
