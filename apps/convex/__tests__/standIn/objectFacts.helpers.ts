/** Stands before `functions/lib/nodes/objectFacts.ts` in the tests (`vitest.config.ts`, `object-stand-in`). */
import type * as Real from "../../functions/lib/nodes/objectFacts";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/nodes/objectFacts.ts?real";
import { internal } from "../../_generated/api";
import { homeIsObject } from "./home.helpers";

// @ts-expect-error as above
export * from "../../functions/lib/nodes/objectFacts.ts?real";
const real = past as typeof Real;
/** Loaded when asked, never kept: each test file loads its own helpers. */
const standIn = () => import("../factsStandIn.helpers");

export const objectFactRows: typeof Real.objectFactRows = async (ctx, workspaceId, options) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.objectFactRows(ctx, workspaceId, options) : await (await standIn()).standInRows(ctx, workspaceId);

export const objectFileKeys: typeof Real.objectFileKeys = async (ctx, workspaceId, roots) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.objectFileKeys(ctx, workspaceId, roots) : await (await standIn()).standInFileKeys(ctx, workspaceId, roots);

export const objectKeysAt: typeof Real.objectKeysAt = async (ctx, workspaceId, paths) => {
  if (await homeIsObject(ctx, workspaceId)) return await real.objectKeysAt(ctx, workspaceId, paths);
  const held = await (await standIn()).standInFileKeys(ctx, workspaceId, [""]);
  return new Map(paths.flatMap((path) => { const key = held.get(path); return typeof key === "string" ? [[path, key] as const] : []; }));
};

export const objectNamesTaken: typeof Real.objectNamesTaken = async (ctx, workspaceId, paths) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.objectNamesTaken(ctx, workspaceId, paths) : await ctx.runQuery(internal.functions.testRows.taken, { workspaceId, paths: [...paths] });

export const objectPathOf: typeof Real.objectPathOf = async (ctx, workspaceId, noteId, kind) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.objectPathOf(ctx, workspaceId, noteId, kind) : await ctx.runQuery(internal.functions.testRows.pathOf, { workspaceId, noteId, kind });

export const objectRowAt: typeof Real.objectRowAt = async (ctx, workspaceId, path) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.objectRowAt(ctx, workspaceId, path) : await ctx.runQuery(internal.functions.testRows.rowAt, { workspaceId, path });
