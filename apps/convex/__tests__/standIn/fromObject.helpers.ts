/** Stands before `functions/lib/grants/fromObject.ts` in the tests (`vitest.config.ts`, `object-stand-in`). */
import type * as Real from "../../functions/lib/grants/fromObject";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/grants/fromObject.ts?real";
import { internal } from "../../_generated/api";
import { homeIsObject } from "./home.helpers";

const real = past as typeof Real;

export const resolveGrant: typeof Real.resolveGrant = async (ctx, userId, locator, options) => {
  if (await homeIsObject(ctx, locator.workspaceId)) return await real.resolveGrant(ctx, userId, locator, options);
  const { workspaceId, noteId, path } = locator;
  const grant: { visible: string[] } | null = await ctx.runQuery(internal.functions.testRows.grant, { userId, workspaceId, noteId, path });
  return (grant === null ? null : { ...grant, visible: new Set(options?.list ? grant.visible : []) }) as Awaited<ReturnType<typeof Real.resolveGrant>>;
};
