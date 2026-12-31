/**
 * Everything the gateway's binding answer carries beside the credential, read in one query (Convex overage cut, the
 * calls PR, 2026-12-02).
 *
 * `controlPlane.openStorageBinding` used to ask six queries for these, each its own Convex function call on every
 * binding the gateway opens from the control plane: the search projection, the meaning index's write target and its
 * switch, the active key rotation, the note cap and the managed-encryption mode. They are plain reads of one
 * workspace's rows, so one query answers all six. Nothing is cached and nothing changed in what is read: each read
 * keeps its own failure, answered exactly as its sibling query's failure was (`failed`), so a billing lookup still
 * never costs somebody their notes and a failed managed-encryption read is still no binding.
 */
import { convexMeaningRebuild } from "./lib/meaningFns/background";
import { v, type Validator } from "convex/values";
import { internalQuery } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { projectionTargetForWorkspaceHandler } from "./lib/fastSearchFns/internal";
import { meaningRowFor } from "./lib/meaningFns/rows";
import { noteCapForWorkspace } from "./lib/billing/freeManaged";
import { gatewayModeForWorkspace } from "./lib/managedEncryptionFns/state";

/** One read's answer, or that it failed: the caller decides what a failure means, as it did per query. */
type Read<T> = { ok: true; value: T } | { ok: false };

async function attempt<T>(read: () => Promise<T>): Promise<Read<T>> {
  try {
    return { ok: true, value: await read() };
  } catch {
    return { ok: false };
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readOf = (value: Validator<any, "required", any>) => v.union(v.object({ ok: v.literal(true), value }), v.object({ ok: v.literal(false) }));

export async function bindingSiblingsFor(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const meaningRow = await attempt(() => meaningRowFor(ctx, workspaceId));
  return {
    projection: await attempt(() => projectionTargetForWorkspaceHandler(ctx, { workspaceId })),
    // As `meaningSearch.writeTargetForWorkspace`.
    meaningTarget: meaningRow.ok
      ? {
          ok: true as const,
          value: (() => {
            const row = meaningRow.value;
            if (!convexMeaningRebuild() || row === null || !row.enabled || row.indexName === undefined) return null;
            if (row.status !== "backfilling" && row.status !== "ready") return null;
            return { indexName: row.indexName, state: row.status as "backfilling" | "ready" };
          })(),
        }
      : { ok: false as const },
    // As `meaningSearch.meaningOnForWorkspace`.
    meaningOn: meaningRow.ok
      ? {
          ok: true as const,
          value: (() => {
            const row = meaningRow.value;
            if (row === null || !row.enabled || row.optedOut === true) return false;
            return row.status !== "releasing" && row.status !== "off";
          })(),
        }
      : { ok: false as const },
    // As `encryptionKeys.getActiveWorkspaceKeyRotation`.
    rotation: await attempt(async () => {
      const rows = await ctx.db
        .query("workspaceKeyRotations")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .collect();
      const active = rows.find((row) => row.status === "in_progress");
      return active === undefined ? null : { fromGeneration: active.fromGeneration, toGeneration: active.toGeneration };
    }),
    noteCap: await attempt(() => noteCapForWorkspace(ctx, workspaceId)),
    encryptionMode: await attempt(() => gatewayModeForWorkspace(ctx, workspaceId)),
  };
}

export const forWorkspace = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    projection: readOf(v.union(v.null(), v.object({ databaseId: v.string(), state: v.union(v.literal("backfilling"), v.literal("ready")) }))),
    meaningTarget: readOf(v.union(v.null(), v.object({ indexName: v.string(), state: v.union(v.literal("backfilling"), v.literal("ready")) }))),
    meaningOn: readOf(v.boolean()),
    rotation: readOf(v.union(v.null(), v.object({ fromGeneration: v.string(), toGeneration: v.string() }))),
    noteCap: readOf(v.union(v.number(), v.null())),
    encryptionMode: readOf(v.union(v.null(), v.literal("migrating"), v.literal("encrypted"), v.literal("decrypting"))),
  }),
  handler: async (ctx, args) => await bindingSiblingsFor(ctx, args.workspaceId),
});
