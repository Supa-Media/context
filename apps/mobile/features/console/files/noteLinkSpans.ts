import { indexByName, linkAnchor, parseLinks, resolveLink, styleOf } from "@context/shared/src/links";

import { archiveFolderNow } from "./jobIcons/jobFoldersNow";
import { aboveTop } from "./absentPath";
import { webUrl } from "./webUrl";

/**
 * Where a note's links are in its text, and which of them this surface can
 * open. Text and a note list in, spans out: `noteLinks.ts` draws and follows
 * them.
 */

/** A followable link in the buffer. */
export interface NoteLinkSpan {
  /** The whole construct, brackets included, so all of it is a target. */
  from: number;
  to: number;
  /** Where it points, already resolved to a path this context holds. */
  path: string;
  /** The place inside that note it names — `msg-…` of `[[day#msg-…]]` — when it names one. */
  anchor?: string;
}

/**
 * Every followable link in `text`.
 *
 * Pure, and exported for its own test: what makes this correct is which links
 * it *refuses*, and that is a property of text and a note list rather than of a
 * mounted editor.
 *
 * The span is widened from the target to the whole link — `[[` and `]]`, the
 * alias, the `!` of an embed, `[label](…)` — because a person aiming at a link
 * aims at the words, and in an inline link the words are the label, which is
 * not the part `parseLinks` returns.
 */
export function noteLinksIn(
  text: string,
  context: { path: string | null; paths?: readonly string[] },
): NoteLinkSpan[] {
  if (context.path === null) return [];
  const byName = indexByName(context.paths ?? [], [archiveFolderNow()]);
  const spans: NoteLinkSpan[] = [];

  for (const link of parseLinks(text)) {
    /*
      `resolveLink` answers `null` for everything that is not a path into this
      bucket — an external URL, a bare anchor, a traversal above the root — and
      for a bare name these paths cannot settle. Each of those is a thing not to
      draw, for a different reason, and they are one branch here because the
      resulting behaviour is the same: leave the text alone.
    */
    /*
      `[site](example.com/page)` is a web page somebody forgot the scheme on,
      not a note in a folder called `example.com` — see `webUrl`. Left to
      `webLinkAt`, which opens it, rather than drawn as a note that is not there.
    */
    if (link.kind === "inline" && webUrl(link.target) !== null) continue;
    const path = resolveLink(link, context.path, byName);
    if (path === null) continue;
    const anchor = linkAnchor(link.target);
    spans.push(anchor === "" ? { ...widen(text, link), path } : { ...widen(text, link), path, anchor });
  }
  return spans;
}

/**
 * Every bare `[[name]]` that no note this surface knows answers to — drawn as
 * an unresolved link rather than as one that works.
 *
 * Live preview paints every `[[…]]` in link colour (it cannot know what
 * resolves), so a bare name nothing matched looked exactly like a link and
 * opened nothing when clicked: the owner's `[[Eve]]`, 2026-10-11. This is the
 * list `noteLinks` dims, with the tooltip saying why, so what looks followable
 * and what is followable are one set again. An embed is not words and is left
 * to `imageBlock`. With `climbs`, a path above the top of the workspace too.
 */
export function unresolvedNoteLinksIn(
  text: string,
  context: { path: string | null; paths?: readonly string[]; climbs?: boolean },
): { from: number; to: number; name: string }[] {
  if (context.path === null) return [];
  const byName = indexByName(context.paths ?? [], [archiveFolderNow()]);
  const out: { from: number; to: number; name: string }[] = [];
  for (const link of parseLinks(text)) {
    const name = link.target.trim().split("#")[0]!;
    const climbs = context.climbs === true && aboveTop(name, context.path);
    if (!climbs && (link.kind !== "wiki" || name === "" || styleOf(name) !== "bare")) continue;
    if (resolveLink(link, context.path, byName) !== null) continue;
    const span = widen(text, link);
    if (text[span.from] === "!") continue;
    out.push({ ...span, name: name.replace(/\.md$/, "") });
  }
  return out;
}

/** Every link in `text` that is not to the web, found or not: what a `closed` page draws as plain words. */
export function notesLinkedIn(text: string): { from: number; to: number }[] {
  return parseLinks(text)
    .filter((link) => webUrl(link.target) === null)
    .map((link) => widen(text, link));
}

/**
 * Grow a target's span to the whole link.
 *
 * Done by scanning outward from the target rather than by re-matching, because
 * the parser has already decided where the link is and a second regex here
 * would be a second, disagreeing answer to the same question.
 */
function widen(text: string, link: { kind: string; start: number; end: number }): {
  from: number;
  to: number;
} {
  if (link.kind === "wiki") {
    const close = text.indexOf("]]", link.end);
    const open = text.lastIndexOf("[[", link.start);
    if (open === -1 || close === -1) return { from: link.start, to: link.end };
    return { from: text[open - 1] === "!" ? open - 1 : open, to: close + 2 };
  }
  const close = text.indexOf(")", link.end);
  const open = text.lastIndexOf("[", link.start);
  if (open === -1 || close === -1) return { from: link.start, to: link.end };
  return { from: text[open - 1] === "!" ? open - 1 : open, to: close + 1 };
}

/** The link under a position, or `null`. */
export function noteLinkAt(spans: readonly NoteLinkSpan[], pos: number): NoteLinkSpan | null {
  return spans.find((span) => pos >= span.from && pos <= span.to) ?? null;
}
