/**
 * Telling a link repair from a person's edit.
 *
 * After a move, links are rewritten in the background to follow the note that moved (`apps/convex/functions/lib/
 * fileOps/references.ts`, `apps/mcp/src/tools/moves/references.js`). Nobody typed those changes, so `convert_pages`
 * must not read them as an edit when it compares a note with what it wrote there (`tools/convertPages.js`).
 *
 * A changed link counts as a repair only when both hold, and anything else is left as it is, which reads as an edit:
 *
 *   1. it names the same note as before, under a name the forwarding ledger says that note has had;
 *   2. it is spelled the way a repair spells it (`expressLink`), in the link's own style or as a path from the root.
 */

import { dirOf, expressLink, indexByName, parseLinks, resolveLink } from "../links.js";
import { forwardPath } from "../forwarding.js";
import { withAreaLine } from "./areaLines.js";

/** `target`'s `#place`, which a repair carries through. */
const anchorOf = (target) => (target.includes("#") ? target.slice(target.indexOf("#")) : "");
const withoutSlash = (target) => target.replace(/^\//, "");

/**
 * What is needed to judge a workspace's links: `paths` is every note's name now, `ledger` its forwarding.
 *
 * A bare name was written when a note since moved still had it, so a name nothing carries now is looked up among the
 * names notes moved away from.
 */
export function linkBook(paths, ledger, archives = []) {
  return { names: indexByName(paths, archives), gone: indexByName([...new Set(ledger.entries.map((entry) => entry.from))]), ledger };
}

/** Whether two paths have been the same note's, whichever way it was moved between them (an undo moves it back). */
function sameNote(ledger, one, other) {
  if (one === other) return true;
  const [oneNow, otherNow] = [forwardPath(ledger, one), forwardPath(ledger, other)];
  return oneNow === other || otherNow === one || (oneNow !== null && oneNow === otherNow);
}

/** Whether `now`, in the note at `at`, is what a repair makes of `was`, written when the note was at `from`. */
function followed(was, now, { from, at, book }) {
  if (was.kind !== now.kind) return false;
  const noteOf = (link, path) => resolveLink(link, path, book.names, { strict: true }) ?? resolveLink(link, path, book.gone, { strict: true });
  const [meant, opens] = [noteOf(was, from), noteOf(now, at)];
  if (meant === null || opens === null) return false;
  if (!sameNote(book.ledger, meant, opens)) return false;
  const rooted = { ...was, target: `root/path${anchorOf(was.target.trim())}` };
  // A path from the root that began with `/` loses it in a repair.
  return [was, rooted].some((link) => withoutSlash(expressLink(link, at, opens)) === withoutSlash(now.target));
}

/**
 * `after` with every link a repair changed put back as `before` has it, so the two can be compared for anything else.
 * `after` itself when its links do not pair up with `before`'s, which only an edit does.
 *
 * @param {string} before the text as it was written, in the note at `from`
 * @param {string} after the text now, in the note at `at`
 * @param {{from: string, at: string, book: ReturnType<typeof linkBook>}} where
 */
export function withoutLinkRepairs(before, after, { from, at, book }) {
  const was = parseLinks(before);
  const now = parseLinks(after);
  if (was.length !== now.length) return after;
  let out = "";
  let cursor = 0;
  now.forEach((link, index) => {
    if (link.target === was[index].target || !followed(was[index], link, { from, at, book })) return;
    out += after.slice(cursor, link.start) + was[index].target;
    cursor = link.end;
  });
  return out + after.slice(cursor);
}

/** `text` with its `area:` line and `works_in` naming where those folders are now, as a repair writes them. */
export function withAreasFollowed(text, book) {
  const moved = { size: book.ledger.entries.length, get: (path) => movedTo(book, path) };
  return withAreaLine(null, text, moved)?.text ?? text;
}

function movedTo(book, path) {
  const to = forwardPath(book.ledger, path);
  return to === null || to === path || dirOf(to) === dirOf(path) ? undefined : to;
}
