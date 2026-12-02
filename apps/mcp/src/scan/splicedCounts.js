/**
 * What the splice scan counts in one note's text: numbers, never the text.
 *
 * Until #151 and #154 (Dec 1), a note the gateway rebuilt whole could be merged letter by letter with a write that
 * landed between its read and its write, splicing two rewrites together. Four kinds of note were written that way.
 * Each is recognised by its own shape, never by its path, and counted to the precision its shape allows (Steve Jobs,
 * 2026-12-02):
 *
 * - `activity.md`: exactly, by its machine copy. A line whose `<!--ctx … -->` no longer reads back is spliced.
 * - A form's response file: exactly, by its rows. A row whose id, author, time or votes no longer have their shape,
 *   or a table row with the wrong number of cells, is spliced (two racing votes stored "@ed@seyi").
 * - A meeting note the gateway wrote, and an inbox capture: only their front matter. A splice in their prose cannot be
 *   told from real writing, so a note counts when its front matter no longer parses.
 *
 * A sealed note (one encrypted under a key this gateway does not hold) is never opened, only counted as skipped.
 */

import { BEGIN_MARKER, END_MARKER, parseFile } from "../../../../packages/shared/src/activity.cjs";
import { meetingNoteFacts } from "../../../../packages/meetings/src/note.js";
import { isEncryptedNote } from "../encryption/format.js";
import { MARKER_RE } from "../forms/render.js";
import { RESPONSE_ID_RE, SECTION_HEADER_RE } from "../forms/grammar.js";

/** Every count the scan answers, in a fixed order. Integers only, nothing else ever leaves. */
export const COUNT_KEYS = Object.freeze([
  "notesRead",
  "sealedSkipped",
  "activityFiles",
  "activitySplicedLines",
  "formFiles",
  "formSplicedLines",
  "meetingNotes",
  "meetingBrokenFrontMatter",
  "captures",
  "captureBrokenFrontMatter",
]);

export function emptyCounts() {
  return Object.fromEntries(COUNT_KEYS.map((key) => [key, 0]));
}

/** Add `more` into `into`, key by key. */
export function addCounts(into, more) {
  for (const key of COUNT_KEYS) into[key] += more[key];
  return into;
}

/**
 * What a run may count, set on the spent ticket and never by the caller (Reviewer, 2026-12-02): `activity` counts
 * activity.md alone, and `full` adds form responses, meeting notes and inbox captures, once Billy has said yes to it.
 */
export const SCAN_SCOPES = Object.freeze(["activity", "full"]);

/** Count one note's text into `counts`. Under `activity` scope every other kind is passed over, uncounted. */
export function countNote(counts, text, scope = "activity") {
  if (typeof text !== "string") return counts;
  counts.notesRead += 1;
  if (isEncryptedNote(text)) {
    counts.sealedSkipped += 1;
    return counts;
  }
  if (text.includes(BEGIN_MARKER)) {
    counts.activityFiles += 1;
    counts.activitySplicedLines += splicedActivityLines(text);
    return counts;
  }
  if (scope !== "full") return counts;
  const firstLine = text.slice(0, text.indexOf("\n") === -1 ? text.length : text.indexOf("\n")).trim();
  const form = MARKER_RE.exec(firstLine);
  if (form) {
    counts.formFiles += 1;
    counts.formSplicedLines += form[2] === "table" ? splicedTableRows(text) : splicedSectionLines(text);
    return counts;
  }
  const front = frontMatter(text);
  if (front !== null && /^meeting-id:/m.test(front)) {
    counts.meetingNotes += 1;
    if (!fieldsParse(front) || meetingNoteFacts(text) === null) counts.meetingBrokenFrontMatter += 1;
    return counts;
  }
  if (front !== null && /^captured:/m.test(front) && /^source:/m.test(front)) {
    counts.captures += 1;
    if (!fieldsParse(front) || !captureFieldsParse(front)) counts.captureBrokenFrontMatter += 1;
  }
  return counts;
}

const MACHINE_COPY = /<!--ctx\s+[\s\S]*?-->/g;

/** Machine copies in the activity region that do not read back as an entry. */
export function splicedActivityLines(text) {
  const begin = text.indexOf(BEGIN_MARKER);
  const body = begin === -1 ? text : text.slice(begin + BEGIN_MARKER.length);
  const end = body.indexOf(END_MARKER);
  const region = end === -1 ? body : body.slice(0, end);
  const copies = region.match(MACHINE_COPY)?.length ?? 0;
  return Math.max(0, copies - parseFile(text).length);
}

/** A response's author, or a voter: one handle, as `personalNameFor` writes it. */
const HANDLE = /^@[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
/** `responseStamp`: minute precision, in UTC. */
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;

function votesRead(value) {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "—") return true;
  return trimmed.split(",").every((name) => HANDLE.test(name.trim()));
}

/** A table row's cells on unescaped pipes, as `parseResponses.js` splits them. */
function cellsOf(line) {
  const cells = [];
  let current = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === "\\" && i + 1 < line.length) {
      current += char + line[i + 1];
      i++;
      continue;
    }
    if (char === "|") {
      cells.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current);
  return cells.slice(1, -1).map((cell) => cell.trim());
}

/** Lines of a table response file that are not a whole row: wrong cell count, or a broken id, author, time or vote. */
export function splicedTableRows(text) {
  const lines = text.split("\n").slice(1).map((line) => line.trim()).filter((line) => line !== "");
  const rows = lines.filter((line) => line.startsWith("|"));
  // A line outside the table is something the renderer never writes.
  let spliced = lines.length - rows.length;
  if (rows.length < 2) return spliced + (rows.length === 0 ? 0 : 1);
  const heading = cellsOf(rows[0]);
  const voted = heading.at(-1) === "Votes";
  for (const row of rows.slice(2)) {
    const cells = cellsOf(row);
    const whole =
      cells.length === heading.length &&
      RESPONSE_ID_RE.test(cells[0]) &&
      HANDLE.test(cells[1]) &&
      STAMP.test(cells[2]) &&
      (!voted || votesRead(cells.at(-1)));
    if (!whole) spliced += 1;
  }
  return spliced;
}

/** A sections response file's structural lines that lost their shape: a response's header, or its votes. */
export function splicedSectionLines(text) {
  let spliced = 0;
  for (const line of text.split("\n").slice(1)) {
    if (line.startsWith("\\")) continue;
    if (line.startsWith("## ")) {
      const header = SECTION_HEADER_RE.exec(line);
      if (!header || !RESPONSE_ID_RE.test(header[1]) || !HANDLE.test(header[2].trim()) || !STAMP.test(header[3])) spliced += 1;
      continue;
    }
    const votes = /^\*\*Votes:\*\*\s*(.*)$/.exec(line);
    if (votes && !votesRead(votes[1])) spliced += 1;
  }
  return spliced;
}

/** The lines between a note's opening `---` and its closing one, or `null` with none. */
function frontMatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? match[1] : null;
}

const FIELD_LINE = /^[A-Za-z_][\w-]*:(?:[ \t].*)?$/;
const LIST_LINE = /^[ \t]+-[ \t]|^-[ \t]/;

/** Every line a field or a list item, and no field named twice. */
function fieldsParse(front) {
  const seen = new Set();
  for (const line of front.split(/\r?\n/)) {
    if (line.trim() === "" || LIST_LINE.test(line)) continue;
    if (!FIELD_LINE.test(line)) return false;
    const name = line.slice(0, line.indexOf(":"));
    if (seen.has(name)) return false;
    seen.add(name);
  }
  return true;
}

/** `writeInboxCapture` writes these values with `JSON.stringify`, so a quoted one still reads as one JSON string. */
const CAPTURE_JSON_FIELDS = ["captured", "source", "external-id", "source-created-at", "source-url"];

function captureFieldsParse(front) {
  for (const line of front.split(/\r?\n/)) {
    const name = line.slice(0, line.indexOf(":"));
    if (!CAPTURE_JSON_FIELDS.includes(name)) continue;
    const value = line.slice(name.length + 1).trim();
    // An older capture may hold a plain value; a quoted one must still close where it opened.
    if (!value.startsWith('"')) continue;
    try {
      if (typeof JSON.parse(value) !== "string") return false;
    } catch {
      return false;
    }
  }
  return true;
}
