/**
 * Starting folders for a personal workspace that never got them.
 *
 * A personal workspace's first check lays out the five standard folders (`managedProvisioningFns/complete.ts`). Until
 * 2026-12-01 that check saw Context's own first notes (the activity log, Tex's notes), called the bucket somebody's
 * context and laid out nothing, so every new account had no folders. The check now leaves those notes out
 * (`lib/scaffold/detect.ts`); this heals any workspace left without them, then or later (Dev, 2026-12-01: "lets make
 * this self healing").
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { DatabaseReader } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";

/** The most bindings one `relayMissingLayouts` run looks at, newest first. */
const RELAY_LAYOUT_SCAN = 1000;
/** A layout queued this recently is still on its way, or was refused this hour: not asked for again. */
const RELAY_LAYOUT_PAUSE_MS = 60 * 60 * 1000;

/** Rows read per path range: enough to find a live one among a few trashed ones. */
const ROWS_PER_RANGE = 20;

/**
 * Whether the workspace's only live rows are Context's own: `activity.md`, and `tex` and everything under it. Read
 * as the four path ranges around those, so a large `tex/` costs nothing.
 */
export async function onlyProductRows(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<boolean> {
  const others = [
    ...(await db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).lt("path", "activity.md"))
      .take(ROWS_PER_RANGE)),
    ...(await db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).gt("path", "activity.md").lt("path", "tex"))
      .take(ROWS_PER_RANGE)),
    ...(await db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).gt("path", "tex").lt("path", "tex/"))
      .take(ROWS_PER_RANGE)),
    ...(await db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).gte("path", "tex0"))
      .take(ROWS_PER_RANGE)),
  ];
  return others.every((row) => row.goneAt !== undefined);
}

/**
 * Heal a personal workspace that never got its five starting folders: hourly, and by hand
 * (`relay-missing-layouts.yml`, with `since` and `dryRun`). Counts only.
 *
 * Until 2026-12-01 a new account's first check saw Context's own first notes and laid out nothing. This asks that
 * check again, with the layout, for a connected personal workspace meant to start with the standard folders that
 * was never laid out (`existing-context` or `empty`) and whose only rows are the activity log and Tex's. It only ever
 * adds: the scaffold's guards refuse over any note of the person's and never write a key that exists, so a second
 * run changes nothing. A workspace with anything of its owner's in it is never queued, so this does not repeat.
 */
export const relayMissingLayouts = internalMutation({
  args: { since: v.optional(v.number()), dryRun: v.optional(v.boolean()) },
  returns: v.object({ looked: v.number(), queued: v.number() }),
  handler: async (ctx, { since, dryRun }): Promise<{ looked: number; queued: number }> => {
    const bindings = await ctx.db.query("storageBindings").order("desc").take(RELAY_LAYOUT_SCAN);
    const now = Date.now();
    let looked = 0;
    let queued = 0;
    for (const binding of bindings) {
      if (binding.createdAt < (since ?? 0)) continue;
      looked += 1;
      if (binding.status !== "connected") continue;
      if (binding.scaffoldReason !== "existing-context" && binding.scaffoldReason !== "empty") continue;
      if (typeof binding.scaffoldQueuedAt === "number" && now - binding.scaffoldQueuedAt < RELAY_LAYOUT_PAUSE_MS) continue;
      const workspace = await ctx.db.get(binding.workspaceId);
      if (workspace === null || workspace.kind !== "personal" || workspace.structureTemplate !== "para") continue;
      if (!(await onlyProductRows(ctx.db, binding.workspaceId))) continue;
      queued += 1;
      if (dryRun === true) continue;
      await ctx.db.patch(binding._id, { scaffoldQueuedAt: now });
      await ctx.scheduler.runAfter(queued * 2_000, internal.functions.provisioning.verifyStorageBinding, {
        workspaceId: binding.workspaceId,
        structure: { template: "para", folders: [], kind: "personal" },
      });
    }
    return { looked, queued };
  },
});
