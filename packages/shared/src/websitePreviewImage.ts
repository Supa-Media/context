/**
 * `image:` on a website page: the picture its link preview shows.
 *
 * It names a picture already in the workspace's own image store, by the bare
 * leaf a page embeds (`paste-….png`), alone or written as an embed
 * (`![[paste-….png]]`, `![alt](paste-….png)`). On `website/index.md` it is the
 * whole site's; another page's own line wins for that page.
 *
 * Read apart from `parseWebsitePage`, and never a page problem: `image:` was an
 * ordinary property before it meant this, so a value that names no stored
 * picture leaves the page published with the card it had. The site check is
 * what tells its owner (`lib/websites/siteCheck.ts`).
 */

import { PUBLISHED_IMAGE_LEAF } from "./publishedImages.ts";

export interface WebsitePreviewImage {
  /** What the line says, unquoted. */
  value: string;
  /** The stored picture it names, or null when it names none. */
  leaf: string | null;
}

/** Optional, independent pictures from the published page's frontmatter. */
export function previewImageField(markdown: string): { previewImage?: string; favicon?: string } {
  const previewImage = websitePreviewImage(markdown)?.leaf;
  const favicon = storedPicture(markdown, "favicon")?.leaf;
  return { ...(previewImage ? { previewImage } : {}), ...(favicon ? { favicon } : {}) };
}

/** The page's `image:` line, or null when it has none (or an empty one). */
export function websitePreviewImage(markdown: string): WebsitePreviewImage | null {
  return storedPicture(markdown, "image");
}

function storedPicture(markdown: string, field: "image" | "favicon"): WebsitePreviewImage | null {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0] !== "---") return null;
  const closing = lines.indexOf("---", 1);
  if (closing < 0) return null;
  for (const line of lines.slice(1, closing)) {
    if (!line.startsWith(field + ":")) continue;
    const value = line.slice(field.length + 1).trim().replace(/^(["'])(.*)\1$/, "$2").trim();
    if (value === "") return null;
    const named =
      /^!?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(value)?.[1] ??
      /^!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)$/.exec(value)?.[1] ??
      value;
    const leaf = named.trim();
    return { value, leaf: PUBLISHED_IMAGE_LEAF.test(leaf) && !leaf.includes("..") ? leaf : null };
  }
  return null;
}
