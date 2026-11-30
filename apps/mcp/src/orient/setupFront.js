/**
 * The front matter of a setup note in the pinned workspace (`ai/production/<job>.md`), read by the gateway for the
 * setups it runs itself: meeting summaries (`meetings/summarySetup.js`) and computer jobs (`machines/jobSettings.js`).
 *
 * The same small subset Tex's setup reader takes (Tex's production module, `readFront`), kept here
 * as the gateway's own copy so the gateway does not import Tex: `key: value` lines, `key:` followed by indented
 * `  sub: value` lines (one level), and `[a, b]` inline lists. Anything else, and any repeated key, is `null`, so a
 * note is never guessed at.
 */

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const TOP_KEY = /^([a-z][a-z0-9_]*):(?: +(.*))?$/;
const SUB_KEY = /^ {2}([a-z][a-z0-9_-]*):(?: +(.*))?$/;

/**
 * A setup note cut into its front matter and its body: `{ front, body }`, where `front` is the parsed block, `null`
 * when the block is outside the subset, and `undefined` when the note opens with none (the body is then the whole
 * text). `body` is untrimmed.
 */
export function splitSetupNote(raw) {
  const text = String(raw ?? "");
  const match = FRONT_MATTER.exec(text);
  if (!match) return { front: undefined, body: text };
  return { front: readFront(match[1]), body: text.slice(match[0].length) };
}

function readFront(block) {
  const data = {};
  let section = null;
  for (const line of block.split(/\r?\n/)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const sub = SUB_KEY.exec(line);
    if (sub) {
      if (section === null || Object.hasOwn(section, sub[1])) return null;
      section[sub[1]] = scalar(sub[2]);
      continue;
    }
    const top = TOP_KEY.exec(line);
    if (!top || Object.hasOwn(data, top[1])) return null;
    if (top[2] === undefined) {
      section = {};
      data[top[1]] = section;
    } else {
      section = null;
      data[top[1]] = scalar(top[2]);
    }
  }
  return data;
}

function scalar(text = "") {
  const value = text.trim();
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    return inner === "" ? [] : inner.split(",").map((item) => unquote(item.trim()));
  }
  return unquote(value);
}

function unquote(text) {
  const quoted = /^(["'])(.*)\1$/.exec(text);
  return quoted ? quoted[2] : text;
}
