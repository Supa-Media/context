/**
 * How the trigram index (`grepIndex.js`) keeps a note: the parts it is cut into, how they are written down, and what a
 * note's text needs besides its bytes.
 */

import comments from "../../../../packages/shared/src/comments.cjs";
import { isEncryptedNote } from "../encryption/format.js";
import { MARKER_KEY } from "../encryption/primitives.js";
import { isCodeResult } from "../privacy/strangerNotes.js";

/** A part ends at the first line end past `PART_MIN` bytes that its line picks, and past `PART_MAX` at any line end. */
const PART_MIN = 2 * 1024;
const PART_MAX = 8 * 1024;
/** One line in this many ends a part, once it is long enough. */
const CUT_EVERY = 16;
/** Parts one note may have: a part's row number is its note's number and its place here. */
export const PARTS_PER_NOTE = 16_384;
/** What a note's text needs that its bytes alone do not give. */
export const PLAIN = 0;
/** Holds a comment marker or a byte order mark: matched whole, as text, with those taken out. */
export const WHOLE = 1;
export const ENCRYPTED = 2;
/** Holds no part, as an encrypted one does, because the index could not take it: every grep reads it whole. */
export const APART = 3;
/** The four tables, by a note's number for them (`ws_grep_notes.tbl`). */
export const TABLES = ["ws_grep_team", "ws_grep_private", "ws_grep_team_old", "ws_grep_private_old"];

export const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
export const encoder = new TextEncoder();
const NEWLINE = 10;
const COMMENT_OPEN = encoder.encode("<!--");
const ENCRYPTION_KEY = encoder.encode(MARKER_KEY);

/** What is kept of a part: its offset, length, first line, slot and the two halves of a hash. */
export const FIELDS = 6;

/** `bytes` cut into parts: `{offset, length, line, h1, h2}`, by lines, at places the lines themselves pick. */
export function partsOf(bytes) {
  const parts = [];
  let start = 0;
  let startLine = 1;
  let line = 1;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let lineHash = 0;
  for (let at = 0; at < bytes.length; at += 1) {
    const byte = bytes[at];
    h1 = Math.imul(h1 ^ byte, 0x01000193);
    h2 = Math.imul(h2 ^ byte, 0x5bd1e995);
    h2 ^= h2 >>> 15;
    if (byte !== NEWLINE) {
      lineHash = Math.imul(lineHash ^ byte, 0x01000193);
      continue;
    }
    line += 1;
    const length = at + 1 - start;
    if (length >= PART_MAX || (length >= PART_MIN && ((lineHash >>> 8) % CUT_EVERY) === 0)) {
      parts.push({ offset: start, length, line: startLine, h1: h1 >>> 0, h2: h2 >>> 0 });
      start = at + 1;
      startLine = line;
      h1 = 0x811c9dc5;
      h2 = 0x9e3779b9;
    }
    lineHash = 0;
  }
  if (start < bytes.length) parts.push({ offset: start, length: bytes.length - start, line: startLine, h1: h1 >>> 0, h2: h2 >>> 0 });
  return parts;
}

/** Whether `needle` is in `bytes`. */
function holds(bytes, needle) {
  for (let at = bytes.indexOf(needle[0]); at !== -1; at = bytes.indexOf(needle[0], at + 1)) {
    let same = 1;
    while (same < needle.length && bytes[at + same] === needle[same]) same += 1;
    if (same === needle.length) return true;
  }
  return false;
}

/** The note as text, a byte order mark left out, and the same with comment markers left out, as grep matches it. */
export const asText = (bytes) => new TextDecoder().decode(bytes);
export const withoutMarkers = (bytes) => asText(bytes).replace(comments.MARKER_RE, "");

const strict = new TextDecoder("utf-8", { fatal: true });
/** Whether the bytes are text as they stand: any other are matched as the text they are read as. */
function readsAsIs(bytes) {
  try {
    strict.decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Which of the first three a note's bytes are. */
export function formOf(bytes) {
  if (holds(bytes, ENCRYPTION_KEY) && isEncryptedNote(asText(bytes))) return ENCRYPTED;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return WHOLE;
  if (!readsAsIs(bytes)) return WHOLE;
  return holds(bytes, COMMENT_OPEN) && asText(bytes) !== withoutMarkers(bytes) ? WHOLE : PLAIN;
}

const CODE_RESULT_TYPE = new TextEncoder().encode("code-result");
/** Whether a note read here is a saved code result (`privacy/strangerNotes.js`): its text is decoded only where it could be. */
export const isCodeResultOf = (path, bytes) => isCodeResult(path) || (holds(bytes, CODE_RESULT_TYPE) && isCodeResult(path, new TextDecoder().decode(bytes)));

/** A note's parts as they are kept (`FIELDS` numbers each), and the slots they stand in. */
export function viewOf(blob) {
  // A note with no text has no parts, which some SQLite drivers keep as NULL.
  if (blob === null || blob === undefined) return new Uint32Array(0);
  const bytes = new Uint8Array(blob.buffer ?? blob, blob.byteOffset ?? 0, blob.byteLength);
  return bytes.byteOffset % 4 === 0 ? new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4) : new Uint32Array(bytes.slice().buffer);
}
export function slotsOf(blob) {
  const view = viewOf(blob);
  const slots = new Set();
  for (let at = 3; at < view.length; at += FIELDS) slots.add(view[at]);
  return [...slots];
}
