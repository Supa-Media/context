"use strict";
/**
 * Live mocks in a note, found the same way by every reader: the app that draws
 * them, the gateway that refuses an oversized one and describes them to an
 * agent (`docs/decisions/app-and-console/live-mocks.md`).
 *
 * Two ways a note carries one:
 *
 *  - **inline**: a ```` ```html-preview ```` fence (or `~~~html-preview`), up to
 *    `INLINE_MOCK_MAX_BYTES` of UTF-8 between its fence lines;
 *  - **a file**: `![[name.html]]` on a line, naming a `.html` file beside the
 *    note (or a workspace path when the name has a `/`).
 *
 * **An unclosed fence is not a mock.** CommonMark lets an unclosed fence run
 * to the end of the document; a mock that did would swallow every heading
 * after it the moment somebody types the opening line. So only a fence with
 * its closing line counts here, and the editor draws an unclosed one as the
 * code it is.
 *
 * Dependency-free CommonJS, like `fileKinds.cjs`, so the gateway and the app
 * read the same copy.
 */

/** The largest inline mock, in UTF-8 bytes of the fence's body. Bigger goes in its own file. */
const INLINE_MOCK_MAX_BYTES = 50 * 1024;

/** The one tag that makes a fence a live mock. A plain `html` fence is somebody quoting markup, and stays code. */
const MOCK_TAG = "html-preview";

/**
 * The tag of an author's HTML drawn with its scripts off (SUPA-286, decision 3;
 * `docs/decisions/app-and-console/html-blocks.md`). Not a mock: it takes no
 * pins and never runs. Same size limit.
 */
const HTML_BLOCK_TAG = "html-block";

const OPEN = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)([^`\n]*)$/;

function utf8Bytes(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Every fenced block whose tag is `html-preview`, in order, closed or not:
 * `{ index, from, to, bodyFrom, bodyTo, body, bytes, closed, line }`, offsets
 * into `text` (`to` is the end of the closing line, or of the text for an
 * unclosed one), `line` 1-based. `index` counts closed mocks only, from 1.
 *
 * @param {string} text
 * @param {string} [tag] `HTML_BLOCK_TAG` for the scripts-off blocks instead.
 */
function htmlFences(text, tag = MOCK_TAG) {
  const fences = [];
  if (typeof text !== "string" || !/(`{3,}|~{3,})[ \t]*html/i.test(text)) return fences;
  const lines = text.split("\n");
  let offset = 0;
  let open = null;
  let mockIndex = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const start = offset;
    offset += line.length + 1;
    const bare = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (open === null) {
      const match = OPEN.exec(bare);
      if (match === null) continue;
      // A backtick fence's info may not hold a backtick (CommonMark), which `OPEN` already refuses.
      open = { marker: match[2], tag: match[3].toLowerCase(), from: start, bodyFrom: offset, line: i + 1 };
      continue;
    }
    const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(bare);
    if (close !== null && close[1][0] === open.marker[0] && close[1].length >= open.marker.length) {
      if (open.tag === tag) {
        const bodyTo = Math.max(open.bodyFrom, start - 1);
        const body = text.slice(open.bodyFrom, bodyTo);
        mockIndex += 1;
        fences.push({ index: mockIndex, from: open.from, to: Math.min(text.length, start + line.length), bodyFrom: open.bodyFrom, bodyTo, body, bytes: utf8Bytes(body), closed: true, line: open.line });
      }
      open = null;
    }
  }
  if (open !== null && open.tag === tag) {
    const body = text.slice(Math.min(open.bodyFrom, text.length));
    fences.push({ index: 0, from: open.from, to: text.length, bodyFrom: Math.min(open.bodyFrom, text.length), bodyTo: text.length, body, bytes: utf8Bytes(body), closed: false, line: open.line });
  }
  return fences;
}

/** The closed inline mocks over `INLINE_MOCK_MAX_BYTES`, in order. */
function oversizedInlineMocks(text) {
  return htmlFences(text).filter((fence) => fence.closed && fence.bytes > INLINE_MOCK_MAX_BYTES);
}

/**
 * The refusal for a save with an oversized inline mock, the same words through
 * MCP and the app, naming the one call that fixes it. `null` when there is none.
 *
 * @param {string} text
 */
function inlineMockRefusal(text) {
  const kb = (bytes) => `${Math.ceil(bytes / 1024)} KB`;
  const big = oversizedInlineMocks(text);
  if (big.length === 0) {
    const block = htmlFences(text, HTML_BLOCK_TAG).find((fence) => fence.closed && fence.bytes > INLINE_MOCK_MAX_BYTES);
    if (block === undefined) return null;
    // Never "move it to a .html file": an embedded file runs its scripts, and this block must not.
    return `nothing was saved: the html-block at line ${block.line} is ${kb(block.bytes)}, and one holds at most ${kb(INLINE_MOCK_MAX_BYTES)}. Make it smaller, or split it into two blocks.`;
  }
  const first = big[0];
  return (
    `nothing was saved: the html-preview block at line ${first.line} is ${kb(first.bytes)}, and an inline mock holds at most ${kb(INLINE_MOCK_MAX_BYTES)}. ` +
    "Move this to a separate .html file and embed it with ![[name.html]]: write the block's HTML to name.html beside this note, " +
    "then replace the block with the line ![[name.html]]."
  );
}

const EMBED = /!\[\[([^\]\n|#]+\.html)(?:#[^\]\n|]*)?(?:\|[^\]\n]*)?\]\]/gi;

/**
 * The `.html` files a note embeds, in order of first appearance, each once:
 * `{ name, line }`. Embeds inside a fence are examples, not mocks, and are left out.
 *
 * @param {string} text
 */
function htmlEmbeds(text) {
  if (typeof text !== "string" || !/\.html/i.test(text)) return [];
  const fenced = codeRanges(text);
  const seen = new Set();
  const embeds = [];
  for (const match of text.matchAll(EMBED)) {
    if (fenced.some(([from, to]) => match.index >= from && match.index < to)) continue;
    const name = match[1].trim();
    if (name === "" || seen.has(name)) continue;
    seen.add(name);
    embeds.push({ name, line: text.slice(0, match.index).split("\n").length });
  }
  return embeds;
}

/** Where every fenced block is, closed or not, any tag: `[from, to]` pairs. */
function codeRanges(text) {
  const ranges = [];
  const lines = text.split("\n");
  let offset = 0;
  let open = null;
  for (const line of lines) {
    const start = offset;
    offset += line.length + 1;
    const bare = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (open === null) {
      const match = OPEN.exec(bare);
      if (match !== null) open = { marker: match[2], from: start };
      continue;
    }
    const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(bare);
    if (close !== null && close[1][0] === open.marker[0] && close[1].length >= open.marker.length) {
      ranges.push([open.from, offset]);
      open = null;
    }
  }
  if (open !== null) ranges.push([open.from, text.length]);
  return ranges;
}

/**
 * Where an embed's name points, from the note that names it: a bare name is
 * the file beside the note, a name with a `/` a workspace path. `null` for a
 * name that climbs (`..`) or is not a `.html` file.
 *
 * @param {string} notePath
 * @param {string} name
 */
function embedPath(notePath, name) {
  const clean = String(name).trim().replace(/^\/+/, "");
  if (clean === "" || !/\.html$/i.test(clean)) return null;
  const parts = clean.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  if (parts.length > 1) return clean;
  const slash = notePath.lastIndexOf("/");
  return slash < 0 ? clean : `${notePath.slice(0, slash + 1)}${clean}`;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * What a reader would see of a mock, as words: its `<title>` (or first heading)
 * and its visible text, scripts, styles and markup taken out, cut to `max`
 * characters. Never a line of its script.
 *
 * @param {string} html
 * @param {number} [max]
 */
function describeHtml(html, max = 280) {
  const source = String(html);
  const decode = (text) =>
    text
      .replace(/&(#\d{1,6}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (whole, name) => {
        if (name[0] === "#") {
          const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
          return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
        }
        return ENTITIES[name.toLowerCase()] ?? whole;
      })
      .replace(/\s+/g, " ")
      .trim();
  const strip = (text) =>
    text
      .replace(/<!--[\s\S]*?(-->|$)/g, " ")
      .replace(/<(script|style|template|noscript|svg|head)\b[\s\S]*?(<\/\1\s*>|$)/gi, " ")
      .replace(/<[^>]*>?/g, " ");
  const titled = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(source) ?? /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(source);
  const title = titled ? decode(strip(titled[1])).slice(0, 120) : "";
  const body = decode(strip(source.replace(/<title\b[\s\S]*?<\/title\s*>/gi, " ")));
  const text = body.length > max ? `${body.slice(0, max - 1).trimEnd()}…` : body;
  return { title, text };
}

module.exports = {
  HTML_BLOCK_TAG,
  INLINE_MOCK_MAX_BYTES,
  MOCK_TAG,
  describeHtml,
  embedPath,
  htmlEmbeds,
  htmlFences,
  inlineMockRefusal,
  oversizedInlineMocks,
  utf8Bytes,
};
