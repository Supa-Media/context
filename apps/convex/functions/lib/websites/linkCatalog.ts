/** The public destinations a website page may name. */

import { DEFAULT_WEBSITE_ROOT, SHARE_ROUTE } from "@context/shared";
import { siteRootFor } from "./siteNotes";
import type { Id } from "../../../_generated/dataModel";
import { internal } from "../../../_generated/api";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { workspacePaying } from "../customDomains/handlers";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import type { WebsiteLinkCatalogEntry } from "../../../../../packages/website/src/links";

export interface WebsiteLinkCatalog {
  entries: WebsiteLinkCatalogEntry[];
  ownedHosts: string[];
  /** The shares could not be read, so a page drawn with this may lack a link it should have. */
  incomplete?: true;
}

/**
 * The catalog a page is drawn with: the site's own pages, and the notes anyone with a link can open, which the
 * workspace's object names. A share of a site page under its folder's real name, wherever the folder is nested, is the
 * page's. Where the object doesn't answer, no share is offered, and the catalog says it is incomplete.
 */
export async function siteLinkCatalog(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<WebsiteLinkCatalog> {
  const catalog: WebsiteLinkCatalog | null = await ctx.runQuery(internal.functions.websites.websiteLinkCatalog, { workspaceId });
  if (catalog === null) return { entries: [], ownedHosts: [] };
  const [links, root] = await Promise.all([publicLinks(ctx, workspaceId), siteRootFor(ctx, workspaceId, { timeoutMs: 2_000 }).catch(() => null)]);
  const ofSite = (path: string) => [root, DEFAULT_WEBSITE_ROOT].some((folder) => folder !== null && path.startsWith(`${folder}/`));
  const shares = (links ?? [])
    .filter(({ path }) => !ofSite(path))
    .map(({ path, token }) => ({ kind: "share" as const, objectKey: path, href: `${SHARE_ROUTE}/${token}`, audience: "public" as const, sourceEtag: null }));
  return { ...catalog, entries: [...catalog.entries, ...shares], ...(links === null ? { incomplete: true } : {}) };
}

async function publicLinks(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<{ path: string; token: string }[] | null> {
  const answer = (await consoleWorkspaceClient(ctx, workspaceId, { caller: "websiteLinks", timeoutMs: 2_000 })
    ?.shareLinks.public()
    .catch(() => null)) as { served?: boolean; links?: { path: string; token: string }[] } | null | undefined;
  return answer?.served === true ? (answer.links ?? []) : null;
}

/** The site's own pages, those published now; `null` for a site that is off or being worked out again. */
export async function websiteLinkCatalogHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<WebsiteLinkCatalog | null> {
  const state = await ctx.db
    .query("websiteStates")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  if (
    state?.state !== "enabled" ||
    state.routeReconciledGeneration === undefined ||
    state.routeUnsafeGeneration !== undefined
  ) {
    return null;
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
