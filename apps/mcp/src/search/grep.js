/**
 * The matching half of `search` with `grep` or `glob` (`tools/grepNotes.js`): a path pattern turned into a test, and a
 * line pattern turned into one, with nothing read from storage here.
 *
 * Lines are matched by ripgrep's engine (`grepEngine.js`), in linear time, in the gateway or in the workspace object.
 */

import comments from "../../../../packages/shared/src/comments.cjs";
import { charColumn, compilePattern, planPattern } from "./grepEngine.js";

/** Longest pattern grep or glob takes. */
export const PATTERN_CAP = 300;
/** Characters of one matching line shown. */
export const LINE_SHOW_CAP = 240;

const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;
const escapeRegex = (text) => text.replace(REGEX_SPECIALS, "\\$&");

/**
 * A glob as a test of a note path: `*` is any run of characters inside one folder name, `**` any number of folders,
 * `?` one character, `{a,b}` either. A pattern with no `/` matches a note's own name in any folder (`status.md`,
 * `*.md`), as `.gitignore` does; one with a `/` matches the whole path from the workspace's top.
 *
 * @returns {{test: (path: string) => boolean, base: string} | {error: string}}
 */
export function compileGlob(pattern) {
  if (typeof pattern !== "string" || pattern.trim() === "") return { error: "glob needs a pattern, like projects/**/status.md or *.md" };
  const glob = pattern.trim().replace(/^\/+/, "");
  if (glob.length > PATTERN_CAP) return { error: `a glob is at most ${PATTERN_CAP} characters` };
  let source = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      const slashAfter = glob[i + 2] === "/";
      source += slashAfter ? "(?:[^/]+/)*" : ".*";
      i += slashAfter ? 2 : 1;
    } else if (c === "*") source += "[^/]*";
    else if (c === "?") source += "[^/]";
    else if (c === "{") {
      depth += 1;
      source += "(?:";
    } else if (c === "}" && depth > 0) {
      depth -= 1;
      source += ")";
    } else if (c === "," && depth > 0) source += "|";
    else source += escapeRegex(c);
  }
  if (depth !== 0) return { error: "a { in the glob is never closed" };
  const anywhere = !glob.includes("/");
  const re = new RegExp(anywhere ? `(?:^|/)${source}$` : `^${source}$`);
  return { test: (path) => re.test(path), base: anywhere ? "" : globBase(glob) };
}

/** The folders at the front of a glob before its first wildcard: `projects/tex/**` is `projects/tex`. */
export function globBase(glob) {
  const parts = glob.split("/");
  const fixed = [];
  for (const part of parts.slice(0, -1)) {
    if (/[*?{]/.test(part)) break;
    fixed.push(part);
  }
  return fixed.join("/");
}

/**
 * A line pattern as a matcher: literal text by default, a regular expression with `regex` (the Rust `regex` crate's
 * syntax, which is ripgrep's: no lookaround or backreferences); case is ignored unless `caseSensitive`. Matching runs
 * in time linear in the text (`grepEngine.js`), so no pattern is refused for being slow. Release it when done.
 *
 * @returns {{lines: (text: string, limit?: number) => {index: number, column: number}[], release: () => void} | {error: string}}
 */
export function compileGrep(pattern, { regex = false, caseSensitive = false } = {}) {
  if (typeof pattern !== "string" || pattern === "") return { error: "grep needs a pattern in query" };
  if (pattern.length > PATTERN_CAP) return { error: `a grep pattern is at most ${PATTERN_CAP} characters` };
  const compiled = compilePattern(pattern, { regex, caseSensitive });
  if (compiled === null) {
    return { error: "not a valid regex here: grep takes ripgrep's syntax (no lookaround or backreferences), or pass the text without regex: true" };
  }
  return compiled;
}

/** What the trigram index is asked for the pattern `compileGrep` compiles (`grepEngine.js` `planPattern`). */
export function planGrep(pattern, options) {
  return planPattern(pattern, options);
}

/**
 * Every line of `text` the matcher matches, numbered from 1 as `fetch` with `lines` numbers them, each cut to show the
 * match. Comment markers are taken out first (they sit inside a line, so line numbers stay the note's own).
 *
 * @returns {{line: number, text: string}[]}
 */
export function matchingLines(text, matcher, limit = Infinity) {
  const plain = String(text).replace(comments.MARKER_RE, "");
  const lines = plain.split("\n");
  return matcher.lines(plain, Number.isFinite(limit) ? limit : undefined).map(({ index, column }) => ({ line: index + 1, text: shownLine((lines[index] ?? "").replace(/\r$/, ""), column) }));
}

/** One matching line as shown: cut to `LINE_SHOW_CAP` characters around the byte `column` its match starts at. */
function shownLine(raw, column) {
  const at = raw.length <= LINE_SHOW_CAP ? 0 : charColumn(raw, column);
  const start = at < LINE_SHOW_CAP / 3 ? 0 : at - Math.floor(LINE_SHOW_CAP / 3);
  const shown = raw.slice(start, start + LINE_SHOW_CAP).trim();
  return `${start > 0 ? "…" : ""}${shown}${start + LINE_SHOW_CAP < raw.length ? "…" : ""}`;
}

const NEWLINE = 10;
const lineDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
/** A line longer than this many bytes is decoded only near its match: a sheet or a JSON file can be one long line. */
const LONG_LINE = LINE_SHOW_CAP * 8;

/** `shownLine` of a long line given as bytes: the same text, from the bytes around the match alone. */
function shownLongLine(line, column) {
  const before = LINE_SHOW_CAP / 3;
  // Back to the start of a character: UTF-8 continuation bytes are 10xxxxxx.
  let from = Math.max(0, column - before * 4);
  while (from > 0 && (line[from] & 0xc0) === 0x80) from -= 1;
  let to = Math.min(line.length, column + LINE_SHOW_CAP * 4);
  while (to < line.length && (line[to] & 0xc0) === 0x80) to -= 1;
  const left = lineDecoder.decode(line.subarray(from, column));
  const cut = from > 0 || left.length >= before;
  const start = cut ? left.length - before : 0;
  const near = left.slice(start) + lineDecoder.decode(line.subarray(column, to)).replace(to === line.length ? /\r$/ : /$^/, "");
  return `${from > 0 || start > 0 ? "…" : ""}${near.slice(0, LINE_SHOW_CAP).trim()}${near.length > LINE_SHOW_CAP || to < line.length ? "…" : ""}`;
}

/**
 * `matchingLines` over UTF-8 bytes that hold no comment marker, decoding only the lines that match. `firstLine` is the
 * number of the bytes' first line, for a part of a note.
 *
 * @returns {{line: number, text: string}[]}
 */
export function matchingLinesOfBytes(bytes, matcher, limit, firstLine = 1) {
  let index = 0;
  let start = 0;
  return matcher.lines(bytes, limit).map((match) => {
    while (index < match.index) {
      start = bytes.indexOf(NEWLINE, start) + 1;
      index += 1;
    }
    const end = bytes.indexOf(NEWLINE, start);
    const line = bytes.subarray(start, end === -1 ? bytes.length : end);
    const text = line.length > LONG_LINE ? shownLongLine(line, match.column) : shownLine(lineDecoder.decode(line).replace(/\r$/, ""), match.column);
    return { line: firstLine + match.index, text };
  });
}
