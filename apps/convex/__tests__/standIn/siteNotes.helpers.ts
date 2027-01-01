/** Stands before `functions/lib/websites/siteNotes.ts` in the tests (`vitest.config.ts`, `object-stand-in`). */
import type * as Real from "../../functions/lib/websites/siteNotes";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/websites/siteNotes.ts?real";
import { internal } from "../../_generated/api";
import { homeIsObject } from "./home.helpers";

// @ts-expect-error as above
export * from "../../functions/lib/websites/siteNotes.ts?real";
const real = past as typeof Real;
/** Loaded when asked, never kept: each test file loads its own helpers. */
const standIn = () => import("../factsStandIn.helpers");

export const publishedNotes: typeof Real.publishedNotes = async (ctx, workspaceId, paths) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.publishedNotes(ctx, workspaceId, paths) : await (await standIn()).standInPublished(ctx, workspaceId, paths);

export const visibleSiteNotes: typeof Real.visibleSiteNotes = async (ctx, workspaceId, paths, clearance) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.visibleSiteNotes(ctx, workspaceId, paths, clearance) : await (await standIn()).standInVisible(ctx, workspaceId, paths, clearance);

export const siteRootFor: typeof Real.siteRootFor = async (ctx, workspaceId, options) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.siteRootFor(ctx, workspaceId, options) : await ctx.runQuery(internal.functions.testRows.siteRoot, { workspaceId });

export const formSiteStartFor: typeof Real.formSiteStartFor = async (ctx, workspaceId, form) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.formSiteStartFor(ctx, workspaceId, form) : await (await standIn()).standInFormStart(ctx, workspaceId, form);
