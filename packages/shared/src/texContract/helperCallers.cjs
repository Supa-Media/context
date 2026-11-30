/**
 * Who may call a helper agent, from its note's `callers:` in the pinned workspace (`ai/agents/<key>.md`, the AI
 * tab's "who may call it" switches). The gateway's email gate (`tools/emailGate.js`) reads the Mail checker's this
 * way; the note is Tex's setup, read by Context through the caller's own reach (`orient/globalNote.js`
 * `readPinnedSetupNote`).
 */

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const KEY = /^[a-z][a-z0-9-]{0,40}$/;

/** The note a helper's setup is in, or `null` for a key that is not one. */
function helperNotePath(key) {
  return typeof key === "string" && KEY.test(key) ? `ai/agents/${key}.md` : null;
}

/** `callers: [a, b]` or `callers: a, b` in a note's front matter, or `null`. */
function helperCallersOf(raw) {
  const front = typeof raw === "string" ? FRONT_MATTER.exec(raw) : null;
  if (!front) return null;
  const line = front[1].split(/\r?\n/).find((entry) => /^callers:/.test(entry));
  if (line === undefined) return null;
  const value = line.slice("callers:".length).trim().replace(/^\[(.*)\]$/, "$1");
  return value
    .split(",")
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter((item) => KEY.test(item));
}

module.exports = { helperNotePath, helperCallersOf };
