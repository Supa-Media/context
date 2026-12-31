/**
 * The one record of where a workspace's notes are read from (`workspaceObjectHomes`; decided by the owner, 2026-11-01;
 * `docs/decisions/storage-and-credentials/workspace-objects.md`). `lib/noteIds/born.ts` writes it.
 */

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type DatabaseReader } from "../_generated/server";

const homeValidator = v.union(v.literal("bucket"), v.literal("dual"), v.literal("object"));
export type NotesHome = "bucket" | "dual" | "object";

async function recordOf(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<Doc<"workspaceObjectHomes"> | null> {
  return await db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/** Where `workspaceId`'s notes are read from: no record is `bucket`. */
export const homeOf = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: homeValidator,
  handler: async (ctx, { workspaceId }) => (await recordOf(ctx.db, workspaceId))?.home ?? "bucket",
});

/**
 * Where `workspaceId`'s notes are read from and when they were last copied whole, as the gateway's binding carries
 * them (`notesHome`, `notesBackfilledAt`), so a store the console builds reads exactly what the gateway's does.
 */
export const notesOf = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({ home: homeValidator, backfilledAt: v.union(v.number(), v.null()) }),
  handler: async (ctx, { workspaceId }) => {
    const record = await recordOf(ctx.db, workspaceId);
    return { home: record?.home ?? "bucket", backfilledAt: record?.backfilledAt ?? null };
  },
});

/** The whole record, for a run to decide what is left to do. */
export const recordFor = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.any(),
  handler: async (ctx, { workspaceId }) => await recordOf(ctx.db, workspaceId),
});

