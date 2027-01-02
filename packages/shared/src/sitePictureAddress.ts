/**
 * Where a published page's stored picture opens, without the host
 * (`docs/decisions/websites/picture-addresses.md`).
 *
 * The control plane writes this address into a page it publishes, and the
 * router answers it (`infra/router/src/sitePictures.ts`) only while the page at
 * `path` still has it. So the address opens nothing by itself: the page is what
 * publishes the picture. It has the one shape the app and the site cleaner
 * accept, `SITE_PICTURE_ADDRESS`.
 */

import { PUBLISHED_IMAGE_LEAF } from "./publishedImages";

export const SITE_PICTURE_PREFIX = "/_site/picture/";

/** As many as a picture can be stored with (`MAX_STORED_IMAGE_BYTES`), so every stored picture is one a page can show. */
export const MAX_SITE_PICTURE_BYTES = 5_000_000;

/** Far past any real page; it bounds one answer's list, not what somebody may publish. */
export const MAX_LINKED_PICTURES = 500;

/** `encodeURIComponent`, with what HTML and CSS quoting care about encoded too. */
export function encodeSitePath(path: string): string {
  return encodeURIComponent(path).replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** A stored picture's extension as its address writes it, or null for a name no page draws. */
export function sitePictureType(leaf: string): "png" | "jpg" | "gif" | "webp" | null {
  if (!PUBLISHED_IMAGE_LEAF.test(leaf) || leaf.includes("..")) return null;
  const type = leaf.slice(leaf.lastIndexOf(".") + 1).toLowerCase();
  return type === "jpeg" ? "jpg" : (type as "png" | "jpg" | "gif" | "webp");
}

/** The address of the picture stored as `leaf`, on the page at `routePath`; null for a name no page draws. */
export async function sitePictureAddress(handle: string, leaf: string, routePath: string): Promise<string | null> {
  const type = sitePictureType(leaf);
  if (type === null) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`stored picture\n${leaf}`));
  const name = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${SITE_PICTURE_PREFIX}${handle}/${name}.${type}?path=${encodeSitePath(routePath)}`;
}
