/**
 * The matching half of `search` with `grep` or `glob` (`tools/grepNotes.js`): a path pattern turned into a test, and a
 * line pattern turned into one, with nothing read from storage here.
 *
 * Grep runs in the gateway's own invocation over text the caller may already read, so a slow pattern costs only that
 * one call; the checks below still refuse the patterns known to run away (nested quantifiers, backreferences,
 * lookbehind), and every line is cut to `LINE_TEST_CAP` characters before it is tested.
 */

import comments from "../../../../packages/shared/src/comments.cjs";

/** Longest pattern grep or glob takes. */
export const PATTERN_CAP = 300;
/** Characters of one line a pattern is tested against. */
export const LINE_TEST_CAP = 4_000;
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
 * A pattern that can run for a very long time on a short line: a group holding a quantifier that is itself repeated
 * (`(a+)+`, `(\w*x?)*`, `(a|aa){2,}`), a backreference, or a lookbehind. Conservative on purpose: a pattern refused
 * here can be written another way, and one let through runs inside a person's search.
 */
function runaway(source) {
  if (/\\[1-9]|\\k</.test(source)) return "backreferences";
  if (/\(\?<[=!]/.test(source)) return "lookbehind";
  // Drop escapes and character classes, then look for a repeated group that holds a quantifier or an alternation.
  const plain = source.replace(/\\./g, "x").replace(/\[(?:[^\]\\]|\\.)*\]/g, "x");
  const stack = [];
  for (let i = 0; i < plain.length; i += 1) {
    const c = plain[i];
    if (c === "(") stack.push({ inner: false });
    else if (c === ")") {
      const group = stack.pop();
      if (!group) continue;
      const next = plain[i + 1];
      const repeated = next === "*" || next === "+" || (next === "{" && /^\{\d*,/.test(plain.slice(i + 1)));
      if (repeated && group.inner) return "a repeated group that already repeats";
      if (stack.length) stack[stack.length - 1].inner ||= group.inner || repeated;
    } else if ((c === "*" || c === "+" || c === "|" || (c === "{" && /^\{\d*,/.test(plain.slice(i)))) && stack.length) {
      stack[stack.length - 1].inner = true;
    }
  }
  return null;
}

/**
 * A line pattern as a test: a literal string by default, a JavaScript regular expression with `regex`; case is
 * ignored unless `caseSensitive`.
 *
 * @returns {{find: (line: string) => number} | {error: string}} `find` answers where in the line the match starts, or -1
 */
export function compileGrep(pattern, { regex = false, caseSensitive = false } = {}) {
  if (typeof pattern !== "string" || pattern === "") return { error: "grep needs a pattern in query" };
  if (pattern.length > PATTERN_CAP) return { error: `a grep pattern is at most ${PATTERN_CAP} characters` };
  if (!regex) {
    const needle = caseSensitive ? pattern : pattern.toLowerCase();
    return { find: (line) => (caseSensitive ? line : line.toLowerCase()).indexOf(needle) };
  }
  const refused = runaway(pattern);
  if (refused) return { error: `this regex uses ${refused}, which can run for a very long time; write it without that` };
  let re;
  try {
    re = new RegExp(pattern, caseSensitive ? "" : "i");
  } catch (error) {
    return { error: `not a valid regex: ${String(error?.message ?? error).slice(0, 120)}` };
  }
  return {
    find: (line) => {
      const match = re.exec(line);
      return match ? match.index : -1;
    },
  };
}

/**
 * Every line of `text` the pattern matches, numbered from 1 as `fetch` with `lines` numbers them, each cut to show the
 * match. Comment markers are taken out of what is shown; the line numbers are the note's own.
 *
 * @returns {{line: number, text: string}[]}
 */
export function matchingLines(text, find, limit = Infinity) {
  const out = [];
  const lines = String(text).split("\n");
  for (let i = 0; i < lines.length && out.length < limit; i += 1) {
    const raw = lines[i].replace(comments.MARKER_RE, "");
    const tested = raw.length > LINE_TEST_CAP ? raw.slice(0, LINE_TEST_CAP) : raw;
    const at = find(tested);
    if (at < 0) continue;
    const start = raw.length <= LINE_SHOW_CAP || at < LINE_SHOW_CAP / 3 ? 0 : at - Math.floor(LINE_SHOW_CAP / 3);
    const shown = raw.slice(start, start + LINE_SHOW_CAP).trim();
    out.push({ line: i + 1, text: `${start > 0 ? "…" : ""}${shown}${start + LINE_SHOW_CAP < raw.length ? "…" : ""}` });
  }
  return out;
}
