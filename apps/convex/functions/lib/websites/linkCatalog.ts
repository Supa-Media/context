/** The public destinations a website page may name. */

import { DEFAULT_WEBSITE_ROOT, SHARE_ROUTE } from "@context/shared";
import { siteRootFor } from "./siteNotes";
import type { Id } from "../../../_generated/dataModel";
import { internal } from "../../../_generated/api";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { workspacePaying } from "../customDomains/handlers";
import { shareStillStands } from "../shares/standing";
import type { WebsiteLinkCatalogEntry } from "./links";

export interface WebsiteLinkCatalog {
  entries: WebsiteLinkCatalogEntry[];
  ownedHosts: string[];
}

const EMPTY_CATALOG: WebsiteLinkCatalog = { entries: [], ownedHosts: [] };

/**
 * The catalog a page is drawn with. A share of a site page under its folder's real name, wherever the folder is nested,
 * is the page's, and only the workspace's object says where that is, so it is asked only when there are shares. Where it
 * doesn't answer, every share is offered: the address still works, and who may read it is checked before it is drawn.
 */
export async function siteLinkCatalog(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<WebsiteLinkCatalog> {
  const catalog: WebsiteLinkCatalog = await ctx.runQuery(internal.functions.websites.websiteLinkCatalog, { workspaceId });
  if (!catalog.entries.some((entry) => entry.kind === "share")) return catalog;
  const root = await siteRootFor(ctx, workspaceId, { timeoutMs: 2_000 }).catch(() => null);
  if (root === null) return catalog;
  return { ...catalog, entries: catalog.entries.filter((entry) => entry.kind !== "share" || !entry.objectKey.startsWith(`${root}/`)) };
}

/**
 * Only currently publishable locators. Content visibility for share entries
 * is rechecked against the bucket by the action before any link is emitted.
 */
export async function websiteLinkCatalogHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<WebsiteLinkCatalog> {
  const state = await ctx.db
    .query("websiteStates")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  if (
    state?.state !== "enabled" ||
    state.routeReconciledGeneration === undefined ||
    state.routeUnsafeGeneration !== undefined
  ) {
    return EMPTY_CATALOG;
  }

  const routes = await ctx.db
    .query("websiteRouteIndex")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .collect();
  const entries: WebsiteLinkCatalogEntry[] = routes.flatMap((row) =>
    row.status === "live" && row.routePath !== null
      ? [
          {
            kind: "route" as const,
            objectKey: row.objectKey,
            href: row.routePath,
            audience: row.audience,
            sourceEtag: row.sourceEtag,
            ...(row.releaseId === undefined || row.releasePageId === undefined
              ? {}
              : { releaseId: row.releaseId, releasePageId: row.releasePageId }),
          },
        ]
      : [],
  );

  const shares = await ctx.db
    .query("noteShares")
    .withIndex("by_workspace_status", (q) =>
      q.eq("workspaceId", args.workspaceId).eq("status", "active"),
    )
    .collect();
  const now = Date.now();
  for (const share of shares) {
    if (
      share.recipientKind !== "anyone" ||
      (share.entryKind ?? "note") !== "note" ||
      share.entryPath.startsWith(`${DEFAULT_WEBSITE_ROOT}/`) ||
      (await shareStillStands(ctx, share, null, now)) === null
    ) {
      continue;
    }
    entries.push({
      kind: "share",
      objectKey: share.entryPath,
      href: `${SHARE_ROUTE}/${share.token}`,
      audience: "public",
      sourceEtag: null,
    });
  }

  let ownedHosts: string[] = [];
  if (await workspacePaying(ctx, args.workspaceId)) {
    const domains = await ctx.db
      .query("customDomains")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .collect();
    ownedHosts = domains
      .filter((row) => row.status === "active")
      .map((row) => row.hostname);
  }
  return { entries, ownedHosts };
}
