/** Stands before `functions/lib/noteIds/consoleLayer.ts` in the tests (`vitest.config.ts`, `object-stand-in`). */
import type * as Real from "../../functions/lib/noteIds/consoleLayer";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/noteIds/consoleLayer.ts?real";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { homeIsObject } from "./home.helpers";
import type { notesForPaths } from "./keyedRows.helpers";

const real = past as typeof Real;
const PROBE = ".context/keyed-probe";

/** The same hooks over Convex's own rows, as production had them until 2026-12-31. */
export function rowsLayoutHooks(ctx: ActionCtx, workspaceId: Id<"workspaces">): Real.ConsoleIdLayoutHooks {
  const lookup: Real.ConsoleIdLayoutHooks["lookup"] = async (paths) => {
    if (paths.length === 1 && paths[0] === PROBE) return { keyed: true, notes: {}, texHomes: {} };
    const noted: Awaited<ReturnType<typeof notesForPaths>> = await ctx.runQuery(internal.functions.testKeyed.notesFor, { workspaceId, paths });
    return {
      keyed: noted.keyed,
      notes: Object.fromEntries(noted.notes.map((entry) => [entry.path, entry])),
      texHomes: Object.fromEntries(noted.texHomes.map(({ path, owner }) => [path, owner])),
    };
  };
  return {
    lookup,
    lookupRead: lookup,
    wrote: async ({ path, key, etag, size, at }) =>
      await ctx.runMutation(internal.functions.testKeyed.recordKeyed, { workspaceId, path, key, etag, ...(size === undefined ? {} : { size }), at: at ?? Date.now() }),
    adopt: async ({ path, noteId, key, etag, size, at }) =>
      await ctx.runMutation(internal.functions.testKeyed.adoptKeyed, { workspaceId, path, noteId, key, etag, ...(size === undefined ? {} : { size }), at }),
    removed: async ({ path, key, at }) => await ctx.runMutation(internal.functions.testKeyed.removeKeyed, { workspaceId, path, key, at }),
  };
}

export function consoleIdLayoutHooks(ctx: ActionCtx, workspaceId: Id<"workspaces">, route: Real.ConsoleLayerRoute): Real.ConsoleIdLayoutHooks {
  const rows = rowsLayoutHooks(ctx, workspaceId);
  const object = real.consoleIdLayoutHooks(ctx, workspaceId, route);
  const hooks = async () => ((await homeIsObject(ctx, workspaceId)) ? object : rows);
  return {
    lookup: async (paths) => await (await hooks()).lookup(paths),
    lookupRead: async (paths) => await (await hooks()).lookupRead(paths),
    wrote: async (record) => await (await hooks()).wrote(record),
    adopt: async (note) => await (await hooks()).adopt(note),
    removed: async (note) => await (await hooks()).removed(note),
  };
}
