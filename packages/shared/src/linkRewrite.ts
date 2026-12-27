/**
 * Rewriting a note's links after a move: the app's copy of `rewriteLinks` in `apps/mcp/src/links.js`. `links.ts`,
 * beside this file, reads and writes one link, and says why there are two copies; `linkParity.test.ts` compares them.
 */

import { expressLink, parseLinks, resolveLink, safeDecode, splitAnchor, styleOf, type Link } from "./links";

export interface RewriteOptions {
  /** Where the referring note was when its links were written. */
  fromPath: string;
  /** Where the referring note is now — the same string if it did not move. */
  toPath: string;
  /** Every moved note, old path to new. */
  renames: ReadonlyMap<string, string>;
  /** Basename to every path carrying it, for bare links. See `indexByName`. */
  byName?: ReadonlyMap<string, string[]>;
  /** Every note's name after the move: a link to a note now at the top level is checked against it (`topLevelPath`). */
  names?: ReadonlyMap<string, string[]>;
  /**
   * Set for a move an AI client made. `relative` is what becomes of a relative link: left as written, or rewritten as a
   * path from the root. `names` is every note's name after the move: a link is only written if it opens its note there.
   * `namesOnly` leaves every link that is a path to the log of moves (`apps/mcp/src/moves/linkReplay.js`).
   */
  inbound?: { relative: "keep" | "rooted"; names: ReadonlyMap<string, string[]>; namesOnly?: true };
}

/**
 * Rewrite every link in one note so it still points where it pointed.
 *
 * `fromPath` is where the note was when its links were written and `toPath` is
 * where it is now — the same string for a note that did not itself move.
 * **Both are needed even when they are equal**, and when they differ this is
 * the whole job: a note carried along by a folder move keeps every link it had,
 * and every relative one of them now needs a different number of `../`.
 *
 * `renames` maps a moved note's old path to its new one. A link resolving to a
 * path that is not in it is still re-expressed when the *referrer* moved, and
 * otherwise left byte-identical.
 *
 * Returns `null` when nothing changed, so a caller can skip the write rather
 * than stamp a new etag and a `.history/` entry on an unchanged file — and
 * otherwise the new text with the number of targets it moved, because the count
 * is what a move reports back and deriving it by diffing afterwards would be a
 * second, disagreeing implementation of "what changed".
 */
export function rewriteLinks(
  text: string,
  { fromPath, toPath, renames, byName, names, inbound }: RewriteOptions,
): { text: string; changed: number } | null {
  const links = parseLinks(text);
  if (links.length === 0) return null;

  let out = "";
  let cursor = 0;
  let changed = 0;

  for (const link of links) {
    const resolved = resolveLink(link, fromPath, byName, { strict: true });
    if (resolved === null) continue;
    const isRelative = inbound !== undefined && styleOf(splitAnchor(link.target.trim()).file) === "relative";
    if (isRelative && inbound.relative === "keep") continue;
    if (inbound?.namesOnly === true && !isBareName(link)) continue;
    const destination = renames.get(resolved) ?? resolved;
    // The referrer stayed put and the target stayed put: nothing to say.
    if (destination === resolved && fromPath === toPath) continue;
    /*
      A bare name resolves by name wherever the referrer lives, so a target
      that stayed put needs nothing however far the referrer moved — and
      re-expressing it would rewrite `[[Eve]]` to `[[eve]]`, the file's own
      spelling, which is a change nobody asked for. See `looselyNamed`.
    */
    if (destination === resolved && link.kind === "wiki" && styleOf(splitAnchor(link.target.trim()).file) === "bare") continue;

    // A note at the root has no path to write but its bare name, which says less than the link did.
    if (isRelative && !destination.includes("/")) continue;
    const rooted = { ...link, target: `root/path${splitAnchor(link.target.trim()).anchor}` };
    let replacement = expressLink(isRelative ? rooted : link, toPath, destination);
    if (inbound === undefined && names !== undefined) replacement = topLevelPath(link, replacement, toPath, destination, names) ?? replacement;
    if (replacement === link.target) continue;
    if (inbound !== undefined && !readsBackAs(link.kind, replacement, toPath, destination, inbound.names)) {
      // A bare name another note has too could open that one, so the link says the path from the root instead. Some
      // names cannot be written there either: `Q1: plans/a.md` reads as a web address, and a wikilink has no way to
      // say `#`, `|` or `]`. Then the link keeps its text.
      replacement = expressLink(rooted, toPath, destination);
      if (!readsBackAs(link.kind, replacement, toPath, destination, inbound.names)) continue;
    }

    out += text.slice(cursor, link.start) + replacement;
    cursor = link.end;
    changed += 1;
  }

  return changed === 0 ? null : { text: out + text.slice(cursor), changed };
}

/** Whether a link says a note's name alone, decoded as `resolveLink` reads it. */
function isBareName(link: Pick<Link, "kind" | "target">): boolean {
  const { file } = splitAnchor(link.target.trim());
  return styleOf(link.kind === "inline" ? safeDecode(file) : file) === "bare";
}

/** Whether `target`, written into the note at `fromPath`, is read back as a link to `path` and could mean no other note. */
function readsBackAs(
  kind: Link["kind"],
  target: string,
  fromPath: string,
  path: string,
  names: ReadonlyMap<string, string[]>,
): boolean {
  const again = parseLinks(kind === "wiki" ? `[[${target}]]` : `[x](${target})`)[0];
  return again !== undefined && again.target === target && resolveLink(again, fromPath, names, { strict: true }) === path;
}

/**
 * How a link written `folder/note` names its note once that is at the top level and the bare name could mean another
 * note. A wikilink says `/note`. An inline link says it from the note it is in, because a website reads `/note.md` as
 * the address of a page. `null` for any other link, and where the bare name can only mean this note.
 */
function topLevelPath(
  link: Link,
  bare: string,
  fromPath: string,
  path: string,
  names: ReadonlyMap<string, string[]>,
): string | null {
  const target = link.target.trim();
  if (path.includes("/") || target.startsWith("/") || styleOf(splitAnchor(target).file) !== "rooted") return null;
  if (readsBackAs(link.kind, bare, fromPath, path, names)) return null;
  const written = expressLink({ ...link, target: `${link.kind === "wiki" ? "/" : "./"}note${splitAnchor(target).anchor}` }, fromPath, path);
  return readsBackAs(link.kind, written, fromPath, path, names) ? written : null;
}
