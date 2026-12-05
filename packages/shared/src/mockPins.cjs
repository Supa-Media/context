/**
 * Pinned comments on a live mock (part 3b of doc collaboration).
 *
 * A pin is an ordinary comment thread in the note's `comments` block
 * (`comments.cjs`), with no anchor in the text and one extra line under its
 * header saying where on which mock it was dropped:
 *
 *     ```comments
 *     p3k9 "checkout.html"
 *     @ pin "checkout.html" 0.4120 0.3180 9f2c1a7b
 *     - 2026-12-03T10:20:00Z @seyi: Make this the default focus.
 *     ```
 *
 * - The name is the mock as the note embeds it: the `![[name.html]]` name, or
 *   `inline:N` for the note's Nth closed `html-preview` fence.
 * - `x` and `y` are fractions of the frame (0 to 1, four places), so a pin
 *   lands on the same spot at any width.
 * - Then `mockHash` of the mock's HTML when the pin was made. When the mock's
 *   HTML no longer hashes to it, the pin is drawn as "Mock changed".
 * - Last, optionally, the device the pin was made on: `mobile`. A pin shows only
 *   on the device it was made on (a fraction of a 390-wide phone is not the same
 *   spot on a 1440-wide desktop). Desktop is the default and is never written,
 *   so a desktop pin's line is the line every earlier reader parses; an earlier
 *   reader that meets `mobile` does not match the line and keeps the thread as
 *   an ordinary one, which is what it does with any line it cannot read.
 *
 * Why a line of its own rather than a new header shape: `parseComments` skips a
 * line it does not recognise and keeps the thread, so every reader that
 * predates pins (Tex's copy of the parser among them) still reads a pin as a
 * thread on the words "checkout.html", and replies, resolves, deletes and the
 * @mention pings work on it unchanged. A header with an extra field would not
 * parse there, and that parser would credit the pin's comments to the thread
 * above it. The comments parser itself is not changed.
 *
 * The margin draws only threads anchored in the text (`margin.ts`), so a pin
 * never shows there: it is listed under its mock.
 */

"use strict";

const comments = require("./comments.cjs");

const { findBlock, lines, newThreadId, parseComments, sanitizeAuthor } = comments;

const PIN_RE = /^@ pin ("(?:[^"\\]|\\.)*") ([0-9.]+) ([0-9.]+) ([0-9a-f]{8,64})(?: (desktop|mobile))?[ \t]*$/;
/** The devices a pin can be made on (`apps/mobile/features/console/files/mockFrame/device.ts`). */
const VIEWPORTS = ["desktop", "mobile"];
const NAME_MAX = 200;
const INLINE_RE = /^inline:([1-9][0-9]{0,3})$/;

/**
 * A short fingerprint of a mock's HTML: FNV-1a over its UTF-16 code units,
 * as 8 hex digits. It only has to tell "the same page" from "an edited page";
 * nothing trusts it beyond drawing a pin amber.
 */
function mockHash(html) {
  const text = String(html ?? "");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** A pin's name, or null: an embedded file's name (as `![[…]]` writes it) or `inline:N`. */
function pinEmbedName(name) {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (INLINE_RE.test(trimmed)) return trimmed;
  if (!trimmed || trimmed.length > NAME_MAX || /[\u0000-\u001f\u007f\u2028\u2029]/.test(trimmed)) return null;
  if (!/\.html$/i.test(trimmed)) return null;
  return trimmed;
}

/** A coordinate as written: a fraction from 0 to 1, four places. Null when it is not one. */
function fraction(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) return null;
  return Math.round(value * 10000) / 10000;
}

function pinLine({ embed, x, y, hash, viewport }) {
  return `@ pin ${JSON.stringify(embed)} ${x.toFixed(4)} ${y.toFixed(4)} ${hash}${viewport === "mobile" ? " mobile" : ""}`;
}

/**
 * Every pin in the note, in the order the block lists them, as
 * `{ thread, embed, x, y, hash, viewport }` with `thread` the parsed comment
 * thread and `viewport` `desktop` (the default) or `mobile`.
 * A pin line that does not read (a hand edit) leaves its thread an ordinary one.
 */
function parsePins(text) {
  const source = typeof text === "string" ? text : "";
  const parsed = parseComments(source);
  const pins = [];
  for (const thread of parsed.threads) {
    if (thread.anchored) continue;
    const firstEvent = thread.events.length > 0 ? thread.events[0].start : thread.end;
    for (const row of lines(source.slice(thread.headerStart, firstEvent))) {
      const match = PIN_RE.exec(row.text);
      if (!match) continue;
      let embed = null;
      try {
        embed = pinEmbedName(JSON.parse(match[1]));
      } catch {
        embed = null;
      }
      const x = fraction(Number(match[2]));
      const y = fraction(Number(match[3]));
      if (embed !== null && x !== null && y !== null) pins.push({ thread, embed, x, y, hash: match[4], viewport: match[5] === "mobile" ? "mobile" : "desktop" });
      break;
    }
  }
  return pins;
}

/** The pins on one mock, numbered from 1 in the order they were made (the block's order). */
function pinsOn(text, embed) {
  return parsePins(text)
    .filter((pin) => pin.embed === embed)
    .map((pin, i) => ({ ...pin, number: i + 1 }));
}

function isoNow(at) {
  const date = at instanceof Date ? at : at === undefined ? new Date() : new Date(at);
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** A comment body as log lines, as `comments.cjs` writes them: the first after the colon, the rest indented. */
function formatBody(body) {
  const rows = String(body ?? "").replace(/\r\n?/g, "\n").replace(/[\u2028\u2029]/g, "\n").trim().split("\n");
  return rows.map((row, i) => (i === 0 ? row : `    ${row}`)).join("\n");
}

/**
 * Start a pinned thread on a mock. Returns `{ id, changes }` (changes against
 * `text`, for `applyChanges` or a CodeMirror dispatch) or `{ error }`.
 * `hash` is `mockHash` of the mock as the commenter saw it; `viewport` the
 * device it was drawn on, `desktop` when left out.
 */
function addPin(text, { embed, x, y, hash, author, body, at, id, random, viewport } = {}) {
  const source = typeof text === "string" ? text : "";
  if (!String(body ?? "").trim()) return { error: "a comment needs some text" };
  const name = pinEmbedName(embed);
  if (name === null) return { error: "pin.embed names the mock: its file name as the note embeds it (name.html), or inline:N for the note's Nth html-preview block" };
  const px = fraction(x);
  const py = fraction(y);
  if (px === null || py === null) return { error: "pin.x and pin.y are fractions of the frame, from 0 (left, top) to 1 (right, bottom)" };
  if (typeof hash !== "string" || !/^[0-9a-f]{8,64}$/.test(hash)) return { error: "a pin needs the mock's hash" };
  if (viewport !== undefined && viewport !== null && !VIEWPORTS.includes(viewport)) return { error: "pin.viewport is the device the pin was made on: desktop (the default) or mobile" };
  const threadId = id && /^[a-z0-9]{4,12}$/.test(id) ? id : newThreadId(source, random);
  const entry = `${threadId} ${JSON.stringify(name)}\n${pinLine({ embed: name, x: px, y: py, hash, viewport })}\n- ${isoNow(at)} ${sanitizeAuthor(author)}: ${formatBody(body)}\n`;
  const block = findBlock(source);
  if (block) {
    const hasThreads = parseComments(source).threads.length > 0;
    return { id: threadId, changes: [{ from: block.bodyEnd, to: block.bodyEnd, insert: `${hasThreads ? "\n" : ""}${entry}` }] };
  }
  const trailing = source.endsWith("\n\n") ? "" : source.endsWith("\n") ? "\n" : source.length ? "\n\n" : "";
  return { id: threadId, changes: [{ from: source.length, to: source.length, insert: `${trailing}\`\`\`comments\n${entry}\`\`\`\n` }] };
}

module.exports = { mockHash, pinEmbedName, parsePins, pinsOn, addPin, VIEWPORTS };
