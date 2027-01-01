/** Stands before `functions/lib/nodes/objectTreeStore.ts` in the tests (`vitest.config.ts`, `object-stand-in`). */
import type * as Real from "../../functions/lib/nodes/objectTreeStore";
import type * as Paged from "../../functions/lib/nodes/manifestStore";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/nodes/objectTreeStore.ts?real";
import { internal } from "../../_generated/api";
import { renderedRules } from "../../functions/lib/nodes/renderedRules";
import { homeIsObject } from "./home.helpers";

// @ts-expect-error as above
export * from "../../functions/lib/nodes/objectTreeStore.ts?real";
const real = past as typeof Real;
const rows = internal.functions.testRows;

export const objectRules: typeof Real.objectRules = async (ctx, workspaceId, audience) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.objectRules(ctx, workspaceId, audience) : renderedRules(await ctx.runQuery(internal.functions.nodesPrivacy.authority, { workspaceId, audience }));

export const objectServedStore: typeof Real.objectServedStore = async (ctx, workspaceId, base, audience, options) => {
  if (await homeIsObject(ctx, workspaceId)) return await real.objectServedStore(ctx, workspaceId, base, audience, options);
  const served = await ctx.runQuery(rows.served, { workspaceId, audience: audience ?? "member" });
  if (served === null) return null;
  const { nodesPagedStore } = (await import("../../functions/lib/nodes/manifestStore")) as typeof Paged;
  return nodesPagedStore(base, async (after, limit, root) => await ctx.runQuery(rows.listLive, { workspaceId, limit, ...(after === undefined ? {} : { after }), ...(root === undefined ? {} : { root }) }), served.mirror);
};

export const objectFolderListing: typeof Real.objectFolderListing = async (ctx, workspaceId, request, options) => {
  if (await homeIsObject(ctx, workspaceId)) return await real.objectFolderListing(ctx, workspaceId, request, options);
  return await ctx.runQuery(rows.listServed, { workspaceId, path: request.path, scope: request.scope, grantedNames: [...request.grantedNames] });
};

export const objectSetTier: typeof Real.objectSetTier = async (ctx, workspaceId, change) => {
  if (await homeIsObject(ctx, workspaceId)) return await real.objectSetTier(ctx, workspaceId, change);
  const owner = await ctx.runQuery(rows.ownerOf, { workspaceId });
  return owner === null ? { ok: false, code: "FORBIDDEN" } : await ctx.runMutation(internal.functions.testAccess.setAccess, { workspaceId, ...change, actor: { userId: owner, role: "owner" } });
};
