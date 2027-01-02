/**
 * The PDFs a published page links: `[the full list](file-<hash>.pdf)`, or the
 * embed Agent Mail writes, `![[file-<hash>.pdf|the full list]]`
 * (`docs/decisions/websites/page-files.md`).
 *
 * A PDF is kept in the workspace's own file store under a name made from its
 * bytes (`noteFiles.cjs`), and has no visibility of its own: it opens from a
 * page anyone can see whose own note names it, at the address below, and from
 * nowhere else. Only a PDF: every other kind stays a download for members.
 */

import { parseLinks } from "./links.ts";
import { MAX_NOTE_PDF_BYTES } from "./noteFiles.cjs";

/** The one shape a stored PDF's name has. */
export const PUBLISHED_FILE_LEAF = /^file-[0-9a-f]{32}\.pdf$/;

/** The most one may be. The control plane hands it over whole, and one answer there can't pass 16 MB. */
export const MAX_PUBLISHED_FILE_BYTES = MAX_NOTE_PDF_BYTES;

export const SITE_FILE_PREFIX = "/_site/file/";

/** `encodeURIComponent`, with what Markdown and HTML quoting care about encoded too. */
function encodePath(path: string): string {
  return encodeURIComponent(path).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Where a page's PDF opens, without the host: it names the page, which is what publishes it. */
export function siteFileAddress(handle: string, leaf: string, routePath: string): string {
  return `${SITE_FILE_PREFIX}${handle}/${leaf}?path=${encodePath(routePath)}`;
}

/** The stored PDF a link's target names, with any `#page=2` after it kept apart; null for any other target. */
export function publishedFileIn(target: string): { leaf: string; anchor: string } | null {
  const [, leaf, anchor] = /^([^#]*)(#[A-Za-z0-9=&,.%-]{0,100})?$/.exec(target.trim()) ?? [];
  return leaf !== undefined && PUBLISHED_FILE_LEAF.test(leaf) ? { leaf, anchor: anchor ?? "" } : null;
}

/** The stored PDFs `markdown` links or embeds, outside code, once each. */
export function publishedFileLeaves(markdown: string): string[] {
  return [...new Set(parseLinks(markdown).flatMap((link) => publishedFileIn(link.target)?.leaf ?? []))];
}
