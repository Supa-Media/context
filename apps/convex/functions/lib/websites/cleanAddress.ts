/** The page an address names when nothing is published at it: the one context.lc writes that way. */

import { normalizeNotePath } from "@context/shared";
import type { Doc } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { shortLinkTokenHandler } from "../shares/shortLinks";
import { shortLinkSlugFrom } from "../shareSlug";

/**
 * context.lc writes `/Summer Camp` as `/summer-camp` before anything looks it up (`cleanUrls.cjs`), so a page opens at that
 * address too, when nothing is published there itself. Two pages that clean to one address open at neither, and a named
 * share keeps its address (`addresses.ts` opens it there, so its card and its visits are the share's).
 */
export async function pagesCleaningTo(ctx: QueryCtx, indexed: Doc<"websiteRouteIndex">[], handle: string, routePath: string) {
  const clean = normalizeNotePath(routePath);
  const pages = clean === null ? [] : indexed.filter((row) => row.status === "live" && row.routePath !== null && normalizeNotePath(row.routePath) === clean);
  const slug = pages.length === 0 || routePath.slice(1).includes("/") ? null : shortLinkSlugFrom(routePath.slice(1));
  return slug !== null && (await shortLinkTokenHandler(ctx, { handle, slug })) !== null ? [] : pages;
}
