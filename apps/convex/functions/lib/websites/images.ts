/**
 * The pasted pictures a published page shows, carried with the page.
 *
 * An `![[paste-….png]]` a page embeds arrives inside the answer, as a `data:`
 * URL, the way its emoji do (`./emoji.ts`); the router gives a large one its own
 * address (`infra/router/src/sitePictures.ts`, `docs/decisions/websites.md`). Only leaves the published text embeds outside code are
 * read (`publishedImageLeaves`): publishing a page publishes the pictures in
 * it and no other object in the store. A leaf with no object, a read that
 * fails, or a picture over the caps is simply absent, and the page says so
 * where the picture would be.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { publishedImageLeaves, type ResolvedWebsitePage } from "@context/shared";
import { PUBLICATION_CLEARANCE } from "./publication";
import { MAX_PAGE_IMAGES, MAX_PUBLISHED_IMAGES } from "../fileOps/publishedImages";
export { MAX_PAGE_IMAGES, MAX_PAGE_IMAGES_TOTAL, MAX_PUBLISHED_IMAGES, MAX_PUBLISHED_IMAGE_BYTES, MAX_PUBLISHED_IMAGES_TOTAL } from "../fileOps/publishedImages";

const PICTURE_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
]);

export function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/** `leaf → data: URL` for the stored pictures `markdowns` embed, within the caps; `forPage` takes one page's own, larger ones. */
export async function readPublishedImages(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  markdowns: readonly string[],
  forPage = false,
): Promise<Record<string, string>> {
  const leaves = [...new Set(markdowns.flatMap(publishedImageLeaves))].slice(0, forPage ? MAX_PAGE_IMAGES : MAX_PUBLISHED_IMAGES);
  if (leaves.length === 0) return {};
  const response = await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId,
    ...PUBLICATION_CLEARANCE,
    operation: { kind: "readPublishedImages", leaves, ...(forPage ? { forPage } : {}) },
  }).catch(() => null);
  if (response?.kind !== "publishedImages") return {};
  const images: Record<string, string> = {};
  for (const { leaf, bytes } of response.pictures) {
    if (!leaves.includes(leaf)) continue;
    const type = PICTURE_TYPES.get(leaf.slice(leaf.lastIndexOf(".") + 1).toLowerCase());
    if (type) images[leaf] = `data:${type};base64,${base64(new Uint8Array(bytes))}`;
  }
  return images;
}

/** A page's optional public icon shares the image budget with its embeds, and
 * is read first: counted last, a page full of photos lost it without a word.
 * HTML pages pass no prose, so their unpublished text never contributes images. */
export async function pagePictures(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  page: Extract<ResolvedWebsitePage, { kind: "page" }>,
  markdown = "",
): Promise<{ images?: Record<string, string> }> {
  const icon = page.audience === "public" && page.favicon ? [`![[${page.favicon}]]`] : [];
  const images = await readPublishedImages(ctx, workspaceId, [...icon, markdown], true).catch(() => ({}));
  return Object.keys(images).length ? { images } : {};
}

/** One page's whole answer, as text: under Convex's 16 MiB and the router's `MAX_ANSWER`. */
export const MAX_PAGE_ANSWER = 15_000_000;

/** `images` without the last ones that would take the answer over: a design repeats a picture wherever it is used, so its size is known only once drawn. */
export function picturesThatFit(assets: { images?: Record<string, string> }, rest: unknown, most = MAX_PAGE_ANSWER): typeof assets {
  let left = most - JSON.stringify(rest).length;
  const images = Object.fromEntries(Object.entries(assets.images ?? {}).filter(([leaf, url]) => {
    const size = leaf.length + url.length + 8;
    if (size > left) return false;
    left -= size;
    return true;
  }));
  return Object.keys(images).length ? { images } : {};
}
