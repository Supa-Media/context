export const SUMMARY_HEADING = "## Summary";
export const NOTES_HEADING = "## My notes";
export const TRANSCRIPT_HEADING = "## Transcript";

/* ------------------------------- YAML ------------------------------------ */

// A meeting title, an attendee name and a detected app name are all strings
// somebody else chose. `Q3: "review"` is a perfectly ordinary title and it is
// also three ways to break a naive `key: value` line, so nothing goes into
// frontmatter without going through here.

/** Bare scalars we allow: no quotes, no colons, no leading indicator characters. */
const SAFE_BARE = /^[A-Za-z][A-Za-z0-9_./-]*(?: [A-Za-z0-9_./-]+)*$/;

/** Words YAML 1.1 readers turn into booleans or null if left unquoted. */
const RESERVED_WORDS = new Set(["y", "n", "yes", "no", "true", "false", "on", "off", "null", "~"]);

/**
 * @param {unknown} value
 * @returns {string}
 */
export function yamlScalar(value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (text !== "" && SAFE_BARE.test(text) && !RESERVED_WORDS.has(text.toLowerCase())) return text;
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
}

/**
 * A flow sequence. Flow rather than a block list because it round-trips through
 * one line and this file's parser is deliberately not a YAML implementation.
 *
 * @param {unknown[]} values
 * @returns {string}
 */
export function yamlFlowList(values) {
  const items = (values ?? []).map((value) => yamlScalar(value));
  return items.length ? `[${items.join(", ")}]` : "[]";
}

/** @param {string} text */
function unescapeDoubleQuoted(text) {
  return text.replace(/\\(.)/g, (_match, char) => (char === "n" ? "\n" : char === "r" ? "\r" : char));
}

/**
 * Split a flow sequence body on commas that are not inside a quoted scalar.
 *
 * @param {string} body
 * @returns {string[]}
 */
function splitFlow(body) {
  const items = [];
  let current = "";
  let quoted = false;
  let escaped = false;
  for (const char of body) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (quoted && char === "\\") {
      current += char;
      escaped = true;
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
      current += char;
      continue;
    }
    if (char === "," && !quoted) {
      items.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim() !== "" || items.length) items.push(current);
  return items;
}

/**
 * @param {string} raw
 * @returns {string|string[]}
 */
export function yamlValue(raw) {
  const text = raw.trim();
  if (text.startsWith("[") && text.endsWith("]")) {
    return splitFlow(text.slice(1, -1))
      .map((item) => yamlValue(item))
      .filter((item) => item !== "");
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    return unescapeDoubleQuoted(text.slice(1, -1));
  }
  return text;
}

/* ----------------------------- line scanning ----------------------------- */

/**
 * Which lines sit inside a fenced code block.
 *
 * This is the whole defence against a user pasting `## Transcript` into their
 * own notes inside a fence — a very normal thing to do when the notes are about
 * this file format. One pass, no AST.
 *
 * @param {string[]} lines
 * @param {number} from  First line to consider; frontmatter's `---` is not a fence.
 * @returns {boolean[]}
 */
function fencedLines(lines, from = 0) {
  const inCode = new Array(lines.length).fill(false);
  /** @type {string|null} */
  let fence = null;
  for (let i = from; i < lines.length; i += 1) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (fence === null) {
      // An info string may not contain a backtick when the fence is backticks.
      if (match && !(match[1][0] === "`" && match[2].includes("`"))) {
        fence = match[1];
        inCode[i] = true;
      }
      continue;
    }
    inCode[i] = true;
    if (match && match[1][0] === fence[0] && match[1].length >= fence.length && match[2].trim() === "") {
      fence = null;
    }
  }
  return inCode;
}

/**
 * Heading lines must be flush left and carry nothing but the heading. That
 * alone keeps an indented code block from being mistaken for a section break;
 * `fencedLines` handles the fenced kind.
 *
 * @param {string} line
 * @param {string} heading
 */
function isHeading(line, heading) {
  return line === heading || (line.startsWith(heading) && line.slice(heading.length).trim() === "");
}

/**
 * @typedef {Object} SectionIndex
 * @property {number} frontmatterEnd  Index of the closing `---`, or -1.
 * @property {number} title           Index of the `# ` line, or -1.
 * @property {number} summary
 * @property {number} notes
 * @property {number} transcript
 * @property {string[]} lines
 */

/**
 * Locate the sections in one pass.
 *
 * The tie-breaks are the interesting part, and both favour the human's text:
 *
 * - `## Summary` and `## My notes` take their **first** occurrence, because we
 *   write them before the notes body.
 * - `## Transcript` takes its **last** occurrence, because we write it after.
 *   So a user who types `## Transcript` into their own notes keeps every word:
 *   the real boundary is still the one further down.
 *
 * @param {string} markdown
 * @returns {SectionIndex}
 */
export function indexSections(markdown) {
  const lines = String(markdown ?? "").split("\n");

  let frontmatterEnd = -1;
  if (lines[0] === "---") {
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i] === "---") {
        frontmatterEnd = i;
        break;
      }
    }
  }

  const bodyStart = frontmatterEnd === -1 ? 0 : frontmatterEnd + 1;
  const inCode = fencedLines(lines, bodyStart);

  let title = -1;
  let summary = -1;
  let notes = -1;
  let transcript = -1;
  for (let i = bodyStart; i < lines.length; i += 1) {
    if (inCode[i]) continue;
    const line = lines[i];
    if (title === -1 && /^# \S/.test(line)) title = i;
    if (summary === -1 && isHeading(line, SUMMARY_HEADING)) summary = i;
    if (notes === -1 && isHeading(line, NOTES_HEADING)) notes = i;
    if (isHeading(line, TRANSCRIPT_HEADING)) transcript = i;
  }
  // A `## Transcript` above the notes heading is the user's, not ours.
  if (transcript !== -1 && notes !== -1 && transcript < notes) transcript = -1;

  return { frontmatterEnd, title, summary, notes, transcript, lines };
}

/**
 * The body of a section, undoing exactly the blank lines the renderer added:
 * one after the heading, one before the next.
 *
 * That is what makes the round trip exact rather than approximate — a note
 * whose body genuinely ends in two blank lines comes back with two.
 *
 * @param {string[]} lines
 * @param {number} start  Heading index.
 * @param {number} end    Index of the next boundary, or lines.length.
 * @returns {string}
 */
export function sectionBody(lines, start, end) {
  const body = lines.slice(start + 1, end);
  if (body.length && body[0] === "") body.shift();
  if (body.length && body[body.length - 1] === "") body.pop();
  return body.join("\n");
}
