/**
 * Notes whose words are a stranger's, told from the note itself (SUPA-373, cloud code jobs).
 *
 * A code job works in a public project anyone could have written, and code saves what it changed as a private note.
 * The words in that note are the project's, so a turn that sees any of them has read a stranger's words. The whole
 * note says so in its front matter (`trust: untrusted`), which `egress.js` reads. A section, a range of lines, or one
 * line shown by a search leaves the front matter behind, so those carry the mark from here:
 *
 * - `saysUntrusted`: the note's own front matter says it. `read_note` puts the line in its header, which every part
 *   of a read keeps (`tools/notes/read.js`).
 * - `isCodeResult`: a saved code result, by the folder and file name code gives it, or by its front matter where the
 *   text is at hand. A search or grep that shows one carries the mark (`tools/search.js`, `tools/grepNotes.js`).
 *   The path is enough on every route, those that answer from an index without the note's text included, and the
 *   file name still says it after the note is moved.
 *
 * Search marks saved code results only: captured mail and meetings carry the same front matter, and marking every
 * search that shows one is a wider change than this.
 */

/** Where Tex's code saves a code job's changes (`Supa-Media/tex` `gateway/agent/codeJobs/savedResult.js`). */
export const CODE_RESULTS_FOLDER = "tex/code-results/";
const CODE_RESULT_NAME = /\.code-result\.md$/i;
/** The line that marks a result or a header as a stranger's words. */
export const UNTRUSTED_LINE = "trust: untrusted";

/** A note's front matter, without its fences, or "" when it has none. */
function frontMatter(text) {
  if (typeof text !== "string") return "";
  return /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1] ?? "";
}

/** Whether the note's own front matter says its words are a stranger's. */
export function saysUntrusted(text) {
  return /^trust:\s*"?untrusted"?\s*$/m.test(frontMatter(text));
}

/** Whether a note is a saved code result. `path` may name another workspace first (`@name/tex/...`). */
export function isCodeResult(path, text = undefined) {
  if (typeof path === "string") {
    const bare = path.replace(/^@[^/]+\//, "");
    if (bare.startsWith(CODE_RESULTS_FOLDER) || CODE_RESULT_NAME.test(bare)) return true;
  }
  return /^type:\s*"?code-result"?\s*$/m.test(frontMatter(text));
}

/** Marks a search's answer when any note it shows is a saved code result: a flag `recordRead` reads, never text. */
export const markedSearch = (result, stranger) => (stranger ? { ...result, untrusted: true } : result);
