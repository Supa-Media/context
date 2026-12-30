import { noteProperties } from "./properties.js";

/**
 * One frontmatter property of a note, changed in its text — the write half of
 * `noteProperties`, for a list that edits a status or an owner in place.
 *
 * ## It changes one line and nothing else
 *
 * The note is somebody's file. Every byte outside the property's own line (or
 * its block list) stays exactly as it was: other keys, comments, their order,
 * the line endings, a byte-order mark, the body. A property that is not there
 * is added as the last line of the frontmatter; a note with no frontmatter
 * gets one. Setting `null` removes the property.
 *
 * ## It refuses rather than guesses
 *
 * Same discipline as the list grammar. A key that is not a property name, a
 * value with a line break or a control character, a value holding both kinds
 * of quote (or a backslash and a `'`), and a frontmatter that is
 * never closed are all refused with a reason, and the text is not touched.
 * Whatever this writes, `noteProperties` reads back as the value given — the
 * check at the end holds that, so a surprise in somebody's frontmatter comes
 * back as an error, never as a quietly different note.
 *
 * A value may also be a list of words, written inline as `key: [a, b]` — the
 * form a folder's status list takes (`statuses.js`). An item that the reader
 * would split or unquote (a comma, a bracket, a quote) is refused.
 *
 * `setNoteProperty(text, key, value)` → `{ text }` or `{ error }`.
 */
export function setNoteProperty(text, key, value, { simple = false } = {}) {
  if (typeof text !== "string") return { error: "there is no note to change" };
  if (typeof key !== "string" || !PROPERTY_NAME.test(key)) return { error: `"${key}" is not a property name` };
  let written = null;
  if (Array.isArray(value)) {
    const items = [];
    for (const item of value) {
      if (typeof item !== "string" || item.trim() === "") return { error: "a list holds words" };
      const trimmed = item.trim();
      if (simple && !plainItem(item)) return { error: "use plain list items without surrounding whitespace" };
      if (/[,[\]"'\p{Cc}]/u.test(trimmed) || /\s#|^#/.test(trimmed)) {
        return { error: `"${trimmed}" cannot hold a comma, a bracket, a quote or " #"` };
      }
      items.push(trimmed);
    }
    written = `[${items.join(", ")}]`;
  } else if (value !== null) {
    if (typeof value !== "string") return { error: "a property takes text" };
    const trimmed = value.trim();
    if (simple && (trimmed !== value || /[\u2028\u2029]/.test(value))) return { error: "use one line without surrounding whitespace" };
    if (trimmed === "") return { error: "a property needs a value; clear it instead" };
    // Any control character, line breaks included: a value is one line.
    if (/\p{Cc}/u.test(trimmed)) return { error: "a property is one line of text" };
    // The reader drops " #…" as a comment before it looks for quotes.
    if (/\s#/.test(trimmed)) return { error: 'a value cannot hold " #", which reads as a comment' };
    written = quoted(trimmed);
    if (written === null) return { error: "a value cannot hold both kinds of quote" };
  }

  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const source = text.slice(bom.length);
  // The reader splits only LF and CRLF. A second key after a bare CR or
  // another line separator must never be mistaken for part of a scalar.
  if (simple && source.startsWith("---")) {
    // The editor stops at the first line starting with three dashes
    // (stripFrontmatter). Never search past that line for another fence.
    const end = source.indexOf("\n---", 3);
    if (!/^---\r?\n/.test(source) || end < 0 || !/^---[ \t]*\r?(?:\n|$)/.test(source.slice(end + 1))) {
      return { error: "the frontmatter fence is ambiguous. Edit it in the note" };
    }
    const header = source.slice(0, end + 1);
    if (/^\.\.\.(?:\s|$)/m.test(header)) {
      return { error: "edit this note directly. Its frontmatter ends with three dots" };
    }
    if (/\r(?!\n)|[\u0085\u2028\u2029]/.test(header)) {
      return { error: "this note has ambiguous frontmatter line breaks. Edit it in the note" };
    }
  }
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  // Keep each original terminator, including mixed endings in the body.
  const lines = source.split("\n");
  const line = written === null ? null : `${key}: ${written}`;

  let result;
  if (!/^---\s*$/.test(lines[0] ?? "") || lines.length < 2) {
    if (line === null) return { text };
    result = bom + ["---", line, "---", ""].join(eol) + (source ? eol + source : "");
  } else {
    const close = lines.findIndex((l, i) => i > 0 && /^---\s*$/.test(l));
    if (close === -1) return { error: "this note's frontmatter is never closed" };
    const at = lastKeyLine(lines, close, key);
    if (simple && at > 0 && (lastKeyLine(lines, at, key) !== -1 || !simpleValue(lines, at, close))) {
      return { error: "this property is repeated, commented or complex. Edit it in the note" };
    }
    if (simple && at > 0) {
      const current = noteProperties(text)[key];
      if (!Array.isArray(value) && Array.isArray(current)) {
        return { error: "this property holds a list. Supply the whole list or edit it in the note" };
      }
      // Keep a quoted scalar or block list byte-for-byte on a retry. The app
      // and MCP both skip persistence when the patch leaves the text intact.
      // Website metadata interprets quoted and bare scalars differently.
      const normalize = ["draft", "nav", "base", "audience", "layout"].includes(key) &&
        typeof value === "string" && written === value && /:\s*["']/.test(lines[at]);
      if ((!normalize && current === value) || (Array.isArray(current) && Array.isArray(value) &&
          current.length === value.length && current.every((item, i) => item === value[i]))) return { text };
    }
    if (at === -1) {
      if (line === null) return { text };
      lines.splice(close, 0, line + (lines[0].endsWith("\r") ? "\r" : ""));
    } else {
      let end = at + 1;
      while (end < close && (/^\s/.test(lines[end]) || /^-\s/.test(lines[end])) && lines[end].trim() !== "") end++;
      const cr = lines[at].endsWith("\r") ? "\r" : "";
      lines.splice(at, end - at, ...(line === null ? [] : [line + cr]));
    }
    result = bom + lines.join("\n");
  }

  const back = noteProperties(result)[key];
  const same = Array.isArray(value)
    ? Array.isArray(back) && back.length === value.length && back.every((item, i) => item === value[i].trim())
    : value === null
      ? back === undefined
      : back === value.trim();
  if (!same) {
    return { error: "this note's frontmatter could not be changed safely" };
  }
  return { text: result };
}

// An SDK cell only represents text or a flat list. The low-level editor still
// supports replacing a whole block. A cell must never remove one by accident.
function plainItem(item) {
  return item !== "" && item === item.trim() && !/[\u2028\u2029]/.test(item) && !/^[|>&*!#]|^[-?](?:\s|$)|:\s|:$|[\s"']#|[{}[\]]/.test(item);
}

function simpleValue(lines, at, close) {
  const value = lines[at].slice(lines[at].indexOf(":") + 1).trim();
  if (/^[{|>&*!#]|[\s"']#/.test(value)) return false;
  if (value.startsWith("[")) {
    if (!value.endsWith("]")) return false;
    const inside = value.slice(1, -1).trim();
    if (inside && !inside.split(",").every(item => plainItem(item.trim()))) return false;
  }
  let gap = false;
  let indent;
  for (let i = at + 1; i < close; i++) {
    const line = lines[i];
    if (!line.trim() || line.startsWith("#")) { gap = true; continue; }
    if (!/^(\s|-(?:\s|$))/.test(line)) break;
    const item = /^( *)- +(.+)$/.exec(line.replace(/\r$/, ""));
    if (gap || value !== "" || !item || !plainItem(item[2])) return false;
    indent ??= item[1];
    if (item[1] !== indent) return false;
  }
  return true;
}

/** The line index of the last top-level `key:` before `close`, or -1. */
function lastKeyLine(lines, close, key) {
  let found = -1;
  for (let i = 1; i < close; i++) {
    const keyed = /^([^:#\s][^:]*?)\s*:(?:\s|$)/.exec(lines[i]);
    if (keyed && keyed[1] === key) found = i;
  }
  return found;
}

/**
 * A value as the reader will read it back: bare when it is plainly text,
 * otherwise in whichever quote it does not contain. A backslash goes in single
 * quotes, since inside double quotes the reader takes it as an escape.
 *
 * `true`, `false` and a plain number are written bare too. Somebody typing
 * `false` into a `draft` property means false, and a website page's `draft`
 * and `nav` are only accepted bare — `draft: "false"` is a page with a
 * problem. Words YAML 1.1 would quietly turn into a boolean or a null (`yes`,
 * `off`, `~`), a capitalised `True`, and a number with a leading zero or a
 * sign are still quoted, because there the person almost certainly meant the
 * text.
 */
function quoted(value) {
  const scalar = /^(true|false|(0|[1-9]\d*)(\.\d+)?)$/.test(value);
  const plain =
    scalar ||
    (/^[^\s\-?:,[\]{}#&*!|>'"%@`]/.test(value) &&
      !/:\s|:$/.test(value) &&
      !/^(true|false|yes|no|null|on|off|~|[-+]?[\d.]+)$/i.test(value));
  if (plain) return value;
  if (!value.includes('"') && !value.includes("\\")) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  return null;
}
export const PROPERTY_NAME = /^[A-Za-z][\w-]*$/;
