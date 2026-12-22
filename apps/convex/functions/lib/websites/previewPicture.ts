/**
 * The picture a site chose for its link previews: the stored one its page's
 * `image:` line names (`packages/shared/src/websitePreviewImage.ts`), else the
 * one the home page names for the whole site.
 *
 * What bounds the read is the shape the site's favicon relies on
 * (`siteIcon.ts`): the caller names an address, never an object. The leaf
 * comes from published text, resolved as an anonymous visitor, and `readImage`
 * applies its own leaf rule at the publication clearance. So the pictures this
 * can return are the ones a public page named, and no other object in the store.
 *
 * Anything that goes wrong (no such picture, one over the cap, bytes that are
 * not a picture, a store that is down) is no picture, and the page keeps the
 * card drawn from its title.
 */

import type { ResolvedWebsitePage } from "@context/shared";
import { sniffImageType } from "@context/shared/src/remoteImage.cjs";
import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashTitle } from "../cardKey";
import { MAX_PUBLISHED_IMAGE_BYTES } from "./images";
import { imageDimensions } from "./imageDimensions";
import { PUBLICATION_CLEARANCE } from "./publication";
import { resolveWebsitePageAs } from "./resolver";

export interface PreviewPicture {
  bytes: ArrayBuffer;
  /** From the bytes, never from the name or the store. */
  contentType: string;
  /** Null when the header does not say; the tags then name no size. */
  size: { width: number; height: number } | null;
  /** The card's cache key: the leaf is a content hash, so a new picture is a new URL. */
  version: string;
}

/** What every unfurler draws. HEIC and the like are not here. */
const SERVED_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

function publicImage(page: ResolvedWebsitePage): string | null {
  return page.kind === "page" && page.audience === "public" ? (page.previewImage ?? null) : null;
}

/** The leaf for an already resolved public page: its own, else the home page's. */
async function pictureLeaf(ctx: ActionCtx, handle: string, page: ResolvedWebsitePage): Promise<string | null> {
  const own = publicImage(page);
  if (own !== null || page.kind !== "page" || page.routePath === "/") return own;
  return publicImage(await resolveWebsitePageAs(ctx, { handle, routePath: "/" }, null));
}

/** The chosen picture for a page `resolveWebsitePageAs` answered an anonymous visitor with. */
export async function readPreviewPicture(
  ctx: ActionCtx,
  handle: string,
  page: ResolvedWebsitePage,
): Promise<PreviewPicture | null> {
  if (page.kind !== "page" || page.audience !== "public") return null;
  try {
    const leaf = await pictureLeaf(ctx, handle, page);
    if (leaf === null) return null;
    const plan = await ctx.runQuery(internal.functions.websites.websiteResolutionPlan, {
      handle,
      routePath: page.routePath,
      actorUserId: null,
    });
    if (plan.kind !== "read" && plan.kind !== "probe") return null;
    const read = await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId: plan.workspaceId,
      ...PUBLICATION_CLEARANCE,
      operation: { kind: "readImage", leaf },
    });
    if (read.kind !== "image" || read.bytes.byteLength > MAX_PUBLISHED_IMAGE_BYTES) return null;
    const bytes = new Uint8Array(read.bytes);
    const contentType = sniffImageType(bytes)?.contentType;
    if (contentType === undefined || !SERVED_TYPES.has(contentType)) return null;
    return {
      bytes: read.bytes,
      contentType,
      size: imageDimensions(bytes),
      version: hashTitle(`image\n${leaf}`),
    };
  } catch {
    return null;
  }
}
