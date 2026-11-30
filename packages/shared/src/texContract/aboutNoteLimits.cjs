/**
 * The person's about note's names and hard size, which Tex reads and keeps
 * (in Tex's repository) and every write to the note is
 * held to (`apps/mcp/src/tools/notes/write.js`, which `remember` also goes
 * through).
 */

const ABOUT_ME_PATH = "tex/about.md";

/**
 * Its name until 2026-11-01, when a person's and a group chat's Tex folders
 * took the same names (`docs/decisions/texting-assistant/tex-folders.md`).
 * Read only when the new name has nothing, until the rename has run
 * everywhere (`apps/convex/functions/texFolderNames.ts`).
 */
const OLD_ABOUT_ME_PATH = "tex/about-me.md";

/**
 * The note's hard size, in lines (the owner, 2026-10-14: "it doesn't need to
 * be more than 500 lines"). Every write to it is refused past this, from any
 * writer (`apps/mcp/src/tools/notes/write.js`, which `remember` also goes
 * through), so the prompt always carries the whole note.
 */
const MAX_ABOUT_ME_LINES = 500;

/** A bound on characters too, so 500 very long lines can't stand in for a book. */
const MAX_ABOUT_ME_CHARS = 40_000;

/** Why a write of `content` to `path` is refused, or null. */
function aboutMeTooLong(path, content) {
  if ((path !== ABOUT_ME_PATH && path !== OLD_ABOUT_ME_PATH) || typeof content !== "string") return null;
  const lines = content.replace(/\n$/, "").split("\n").length;
  if (lines <= MAX_ABOUT_ME_LINES && content.length <= MAX_ABOUT_ME_CHARS) return null;
  return (
    `too long: ${ABOUT_ME_PATH} holds at most ${MAX_ABOUT_ME_LINES} lines and ${MAX_ABOUT_ME_CHARS} characters ` +
    `(this is ${lines} lines, ${content.length} characters). Nothing was written. ` +
    "Condense it: merge repeated facts, drop what's stale, keep one short line per fact."
  );
}

module.exports = { ABOUT_ME_PATH, OLD_ABOUT_ME_PATH, MAX_ABOUT_ME_LINES, MAX_ABOUT_ME_CHARS, aboutMeTooLong };
