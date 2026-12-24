/**
 * A sheet read for a few of its columns: what `parseSheet` answers, with only the cells a formula names, so a metric
 * over a synced sheet of tens of thousands of rows does not hold every id, title and hash beside them. Read whole, a
 * 3.4 MB sheet takes 36 to 48 MB of memory, where the gateway's isolate has 128 MB for everything it is doing
 * (Dev, 2026-12-24: every metric on the Areas chart showed "…", and in production no read of them finished).
 *
 * The rules are `parseCsvRecords`'s and `parseSheet`'s, cell for cell and limit for limit (`narrowSheet.test.mjs` holds
 * the two together): quoted fields, doubled quotes, CRLF, blank lines dropped, a short row filled with "".
 */

import { MAX_SHEET_BYTES, MAX_SHEET_ROWS, parseHeaderCell } from "../sheets/csv.js";
import { columnKey } from "./formula/parse.js";

/** Different values a column may have and still be stored once each: a tool, a status, a day. */
const REPEATS_KEPT = 500;

const COMMA = 44;
const LF = 10;
const CR = 13;
const QUOTE = 34;

/**
 * Calls `cell(index, from, to, text)` for each cell, `text` null where it is `src.slice(from, to)`, and `end(cells,
 * blank)` after each record, which answers false to stop.
 */
function scan(src, cell, end) {
  const length = src.length;
  let at = 0;
  let index = 0;
  let onlyEmpty = true;
  while (at <= length) {
    // The end of the text ends a record only where one has begun.
    if (at === length && index === 0) return;
    let to = at;
    let text = null;
    if (src.charCodeAt(at) === QUOTE || (src.charCodeAt(at) === CR && src.charCodeAt(at + 1) !== LF)) {
      const read = quoted(src, at);
      text = read.text;
      to = read.to;
    } else {
      let code = src.charCodeAt(to);
      while (to < length && code !== COMMA && code !== LF && code !== CR) {
        to += 1;
        code = src.charCodeAt(to);
      }
    }
    // A CR inside a record is only ever a CRLF's: anything else is read a character at a time.
    if (text === null && src.charCodeAt(to) === CR && src.charCodeAt(to + 1) !== LF && to < length) {
      const read = quoted(src, at);
      text = read.text;
      to = read.to;
    }
    if ((text === null ? to > at : text !== "") || index > 0) onlyEmpty = false;
    cell(index, at, to, text);
    index += 1;
    const code = to < length ? src.charCodeAt(to) : -1;
    if (code === COMMA) {
      at = to + 1;
      // A comma at the very end leaves one more, empty, cell.
      if (at === length) {
        cell(index, at, at, null);
        end(index + 1, false);
        return;
      }
      continue;
    }
    if (end(index, onlyEmpty) === false || code === -1) return;
    at = code === CR && src.charCodeAt(to + 1) === LF ? to + 2 : to + 1;
    index = 0;
    onlyEmpty = true;
  }
}

/** One field read a character at a time, as `parseCsvRecords` does: its text and where it stopped. */
function quoted(src, from) {
  let text = "";
  let inside = false;
  let i = from;
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (inside) {
      if (ch !== '"') text += ch;
      else if (src[i + 1] === '"') {
        text += '"';
        i += 1;
      } else inside = false;
      continue;
    }
    if (ch === '"' && text === "") inside = true;
    else if (ch === "," || ch === "\n") break;
    else if (ch === "\r") {
      if (src[i + 1] !== "\n") break;
    } else text += ch;
  }
  return { text, to: i };
}

/**
 * `{columns, rows}` for `text`, every column named in `columns` and only those in `wanted` (by `columnKey`), with the
 * first date column always, in each row; or null for a sheet too large to read, as `parseSheet`'s `tooLarge` is.
 */
export function narrowSheet(text, wanted) {
  const whole = String(text ?? "");
  // A character is at most three bytes of UTF-8, so only a sheet that could be over is measured.
  if (whole.length * 3 > MAX_SHEET_BYTES && new TextEncoder().encode(whole).byteLength > MAX_SHEET_BYTES) return null;
  const src = whole.replace(/^\uFEFF/, "");
  const header = [];
  const rows = [];
  let columns = null;
  let keep = [];
  let row = null;
  let tooLarge = false;
  scan(
    src,
    (index, from, to, given) => {
      if (columns === null) {
        header.push(given ?? src.slice(from, to));
        return;
      }
      const column = keep[index];
      if (column === undefined || column === null) return;
      row ??= blankRow(keep);
      const value = given ?? src.slice(from, to);
      const same = column.seen.get(value);
      if (same === undefined && column.seen.size < REPEATS_KEPT) column.seen.set(value, value);
      row[column.name] = same ?? value;
    },
    (cells, blank) => {
      if (blank) {
        if (columns === null) header.length = 0;
        row = null;
        return true;
      }
      if (columns === null) {
        columns = header.map(parseHeaderCell);
        columns.forEach((column, n) => {
          if (!column.name) column.name = `column ${n + 1}`;
        });
        const firstDate = columns.findIndex((column) => column.type === "date");
        const names = new Set(columns.filter((column, n) => n === firstDate || wanted.has(columnKey(column.name))).map((column) => column.name));
        keep = columns.map((column) => (names.has(column.name) ? { name: column.name, seen: new Map() } : null));
        return true;
      }
      rows.push(short(row ?? blankRow(keep), keep, cells));
      row = null;
      if (rows.length > MAX_SHEET_ROWS) {
        tooLarge = true;
        return false;
      }
      return true;
    },
  );
  return tooLarge ? null : { columns: columns ?? [], rows };
}

const blankRow = (keep) => {
  const row = {};
  for (const column of keep) if (column !== null) row[column.name] = "";
  return row;
};

/** Two columns of one name: the later one's cell stands, and is "" where the row stops before it, as `parseSheet`'s. */
function short(row, keep, cells) {
  for (let n = cells; n < keep.length; n += 1) if (keep[n] !== null) row[keep[n].name] = "";
  return row;
}
