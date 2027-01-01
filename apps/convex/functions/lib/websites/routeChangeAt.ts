/**
 * A change named by its paths that may narrow a website from outside
 * `website/`: a privacy change, a move, a delete, or a queued move starting,
 * turning round or finishing (`rowMove.ts`, `rowMoveChunks.ts`).
 *
 * `operationTouchesWebsite` (`./changes.ts`) answers for `website/` by path
 * alone. A page can also publish the notes of a folder it names with
 * `folder:`, and nothing about `features/` says so: moving it, or making it
 * private, took its notes off the site only at the next quarter-hourly sweep,
 * and the menu went on listing their titles until then. The route index knows
 * which notes are published, so a change reaches the site when one of its
 * paths is `website/`, `privacy.md`, or holds (or is held by) a published
 * note's key. A folder a page names that published nothing has nothing a
 * change could take away; anything it would add waits for Publish.
 */

import { type Infer, v } from "convex/values";
import { DEFAULT_WEBSITE_ROOT } from "@context/shared";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../../../_generated/server";
import type { FileOperation, OperationResult } from "../filesFns/operationTypes";
import { PRIVACY_KEY, foldPath } from "../privacy";
import { operationMayRestrictWebsite, operationNamesPaths, operationTouchesWebsite, websiteNarrowingPaths } from "./changes";
import { siteRootFor } from "./siteNotes";
import { recordRouteChangeHandler } from "./routes";

/** Whether two paths are one, or one holds the other. */
function pathsOverlap(left: string, right: string): boolean {
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

function normalized(path: string): string {
  return path.replace(/^\/+|\/+$/g, "");
}

/** Whether a change at any of `paths` may change what this workspace's site publishes. */
export async function routeChangeReaches(
  ctx: Pick<QueryCtx, "db">,
  workspaceId: Id<"workspaces">,
  paths: readonly string[],
  root: string = DEFAULT_WEBSITE_ROOT,
): Promise<boolean> {
  const named = paths.map(normalized).filter((path) => path !== "");
  if (named.length === 0) return false;
  if (named.some((path) => foldPath(path) === PRIVACY_KEY || pathsOverlap(path, DEFAULT_WEBSITE_ROOT) || pathsOverlap(path, root))) {
    return true;
  }
  const rows = await ctx.db
    .query("websiteRouteIndex")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  return rows.some((row) => named.some((path) => pathsOverlap(path, row.objectKey)));
}

/**
 * What became of a change named by its paths. `elsewhere`: the site is on and nothing here ties the change to it, but its
 * folder may be nested somewhere only the workspace's object knows (`markNestedSite`).
 */
export const routeChangeValidator = v.union(v.literal("marked"), v.literal("elsewhere"), v.literal("none"));
type RouteChange = Infer<typeof routeChangeValidator>;

/** Mark the site stale (and, with `unsafe`, withhold its menu) when the change reaches it, its folder being at `root`. */
export async function recordRouteChangeAtHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces">; paths: string[]; root?: string; unsafe?: boolean },
): Promise<RouteChange> {
  const state = await ctx.db
    .query("websiteStates")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  if (state?.state !== "enabled") return "none";
  if (!(await routeChangeReaches(ctx, args.workspaceId, args.paths, args.root))) return args.root === undefined ? "elsewhere" : "none";
  const marked = await recordRouteChangeHandler(ctx, {
    workspaceId: args.workspaceId,
    ...(args.unsafe === undefined ? {} : { unsafe: args.unsafe }),
  });
  return marked ? "marked" : "none";
}

/**
 * The second look at a change that was `elsewhere`, with the site's folder where the workspace's object says it is. Where
 * it can't say, or a folder went to the trash (`gone`), perhaps with the site's in it, the site is looked at again.
 */
export async function markNestedSite(
  ctx: ActionCtx,
  { gone = false, ...args }: { workspaceId: Id<"workspaces">; paths: string[]; unsafe?: boolean; gone?: boolean },
): Promise<void> {
  const root = await siteRootFor(ctx, args.workspaceId, { timeoutMs: 2_000 }).catch(() => null);
  if (root === null || (gone && root === DEFAULT_WEBSITE_ROOT)) await ctx.runMutation(internal.functions.websites.recordRouteChange, { workspaceId: args.workspaceId });
  else if (root !== DEFAULT_WEBSITE_ROOT) await ctx.runMutation(internal.functions.websites.recordRouteChangeAt, { ...args, root });
}

/** A change named by its paths, for a caller that can ask the object. */
export async function markRouteChangeAt(ctx: ActionCtx, args: { workspaceId: Id<"workspaces">; paths: string[]; unsafe?: boolean }): Promise<void> {
  if ((await ctx.runMutation(internal.functions.websites.recordRouteChangeAt, args)) === "elsewhere") await markNestedSite(ctx, args);
}

/**
 * Where the website's folder is, asked only for a change that may land
 * outside `website/` and could therefore be under the folder nested
 * somewhere else (owner, 2026-10-21). A read changes nothing and asks nothing.
 */
async function nestedSiteRoot(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  operation: FileOperation,
  result: OperationResult,
): Promise<string> {
  if (!operationNamesPaths(operation, result) || operationTouchesWebsite(operation, result)) return DEFAULT_WEBSITE_ROOT;
  return await siteRootFor(ctx, workspaceId).catch(() => DEFAULT_WEBSITE_ROOT);
}

/**
 * After a file operation lands (the credential barrier): a change under
 * `website/` or to `privacy.md` marks the index stale, unsafe when it may
 * restrict; a privacy change, move or delete elsewhere does when it reaches a
 * published note. Never fails the operation, whose answer already stands.
 */
export async function markWebsiteAfterOperation(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  operation: FileOperation,
  result: OperationResult,
): Promise<void> {
  const root = await nestedSiteRoot(ctx, workspaceId, operation, result);
  if (operationTouchesWebsite(operation, result, root)) {
    await ctx
      .runMutation(internal.functions.websites.recordRouteChange, {
        workspaceId,
        unsafe: operationMayRestrictWebsite(operation, result, root),
      })
      .catch(() => {});
  }
  const paths = websiteNarrowingPaths(operation, result, root);
  if (paths.length > 0) {
    await ctx
      .runMutation(internal.functions.websites.recordRouteChangeAt, { workspaceId, paths, root, unsafe: true })
      .catch(() => {});
  }
}
