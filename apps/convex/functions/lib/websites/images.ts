/**
 * The pasted pictures a published page shows, carried with the page.
 *
 * Asked for `linked`, a page anyone may see names each `![[paste-….png]]` it
 * embeds by its address and carries none of the bytes, so nothing here bounds
 * what its pictures come to: the router answers each one from the store
 * (`infra/router/src/sitePictures.ts`, `docs/decisions/websites/picture-addresses.md`).
 * Otherwise (a members-only page, the native app, a picture of the site's
 * design) a picture arrives inside the answer, as a `data:` URL, the way its
 * emoji do (`./emoji.ts`), within the caps below. Either way, only leaves the published text embeds outside code are
 * read (`publishedImageLeaves`): publishing a page publishes the pictures in
 * it and no other object in the store. A leaf with no object, a read that
 * fails, or a picture over the caps is simply absent, and the page says so
 * where the picture would be.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { MAX_LINKED_PICTURES, publishedImageLeaves, sitePictureAddress, stripWebsiteCast, stripWebsiteJoin, type ResolvedWebsitePage } from "@context/shared";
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

/**
 * The stored pictures a page anyone may see publishes by address: its icon, and
 * what its own words embed. Nothing of a members-only page, and nothing an HTML
 * page's note says, whose words are never published. This is the one place that
 * says so: the page's addresses are written from it, and no picture is read for
 * an address it does not name (`pagePicture.ts`).
 */
export function linkedPictureLeaves(drawn: { page: Extract<ResolvedWebsitePage, { kind: "page" }>; body: string; design?: { html: boolean } }): string[] {
  if (drawn.page.audience !== "public") return [];
  const icon = drawn.page.favicon ? publishedImageLeaves(`![[${drawn.page.favicon}]]`) : [];
  const words = drawn.design?.html === true ? [] : publishedImageLeaves(stripWebsiteJoin(stripWebsiteCast(drawn.body)));
  return [...new Set([...icon, ...words])].slice(0, MAX_LINKED_PICTURES);
}

/** `leaf → address` for the pictures `drawn` publishes, of those `markdown` (its words as served) still shows. */
async function pictureAddresses(handle: string, drawn: Parameters<typeof linkedPictureLeaves>[0], markdown: string): Promise<Record<string, string>> {
  const shown = new Set([...publishedImageLeaves(markdown), drawn.page.favicon]);
  const leaves = linkedPictureLeaves(drawn).filter((leaf) => shown.has(leaf));
  const addresses = await Promise.all(leaves.map(async (leaf) => [leaf, await sitePictureAddress(handle, leaf, drawn.page.routePath)] as const));
  return Object.fromEntries(addresses.filter((entry): entry is readonly [string, string] => entry[1] !== null));
}

/** A page's optional public icon shares the image budget with its embeds, and
 * is read first: counted last, a page full of photos lost it without a word.
 * HTML pages pass no prose, so their unpublished text never contributes images. */
export async function pagePictures(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  page: Extract<ResolvedWebsitePage, { kind: "page" }>,
  markdown = "",
  /** The page being drawn and its site's handle, to name its pictures by address instead. */
  linked?: { handle: string; drawn: Parameters<typeof linkedPictureLeaves>[0] },
): Promise<{ images?: Record<string, string> }> {
  const addresses = linked === undefined ? {} : await pictureAddresses(linked.handle, linked.drawn, markdown);
  const inline = [...(page.audience === "public" && page.favicon ? [page.favicon] : []), ...publishedImageLeaves(markdown)]
    .filter((leaf) => !Object.hasOwn(addresses, leaf)).map((leaf) => `![[${leaf}]]`);
  const images = { ...addresses, ...(await readPublishedImages(ctx, workspaceId, inline, true).catch(() => ({}))) };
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
