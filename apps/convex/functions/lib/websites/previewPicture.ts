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
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashTitle } from "../cardKey";
import { MAX_PUBLISHED_IMAGE_BYTES } from "./images";
import { imageDimensions } from "./imageDimensions";
import { PUBLICATION_CLEARANCE } from "./publication";
import { renderWebsitePage, resolveWebsitePageAs } from "./resolver";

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

/** An address as a crawler is told of it, and the workspace it is in when it is a page. */
export interface PreviewPage {
  page: ResolvedWebsitePage;
  workspaceId: Id<"workspaces"> | null;
}

/**
 * Resolve an address for its link preview, as an anonymous visitor.
 *
 * A crawler waits a few seconds and keeps what it got, so a preview does only
 * the work its words need: never the design, and nothing past the front matter
 * when that already says enough (`frontOnly`, or a page with a description).
 * Every check a visitor's request passes has passed before `render` is called;
 * a page with no description is still drawn, so its excerpt is taken from the
 * text a visitor is shown and never from anything the drawing leaves out.
 */
export async function resolveForPreview(
  ctx: ActionCtx,
  args: { handle: string; routePath: string },
  frontOnly = false,
): Promise<PreviewPage> {
  let workspaceId: Id<"workspaces"> | null = null;
  const page = await resolveWebsitePageAs(ctx, args, null, async (innerCtx, drawn) => {
    workspaceId = drawn.workspaceId;
    if (frontOnly || drawn.design?.html === true || drawn.page.description !== null) return drawn.page;
    const { design: _undrawn, ...words } = drawn;
    return await renderWebsitePage(innerCtx, words);
  });
  return { page, workspaceId };
}

function publicImage(page: ResolvedWebsitePage): string | null {
  return page.kind === "page" && page.audience === "public" ? (page.previewImage ?? null) : null;
}

/** The picture chosen for a page: its own `image:`, else the home page's (`home`). */
export async function readPreviewPicture(
  ctx: ActionCtx,
  { page, workspaceId }: PreviewPage,
  home: Promise<PreviewPage> | null,
): Promise<PreviewPicture | null> {
  if (page.kind !== "page" || page.audience !== "public" || workspaceId === null) return null;
  try {
    const leaf = publicImage(page) ?? (home === null ? null : publicImage((await home).page));
    if (leaf === null) return null;
    const read = await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId,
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
