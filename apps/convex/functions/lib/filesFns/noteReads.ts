/**
 * Reading a context from the console: a folder listing, a page of
 * the offline mirror's manifest, and the activity file (notes are read through the gateway). Any
 * member may call these, and sees what their clearance allows.
 *
 * Handler bodies of functions `functions/files.ts` registers, moved verbatim;
 * the registrations (names, args, returns) stay there.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { ActivityEntry } from "../activity";
import { callerId } from "./access";

/**
 * The activity this caller may see, newest first.
 *
 * An action because it reads the bucket, and the bucket is behind the
 * credential barrier — the same one every other file read goes through. What
 * comes back is already filtered: `runFileOperation` applies the caller's own
 * scope and granted names, so a member never receives an entry about a note
 * they cannot open, and never a count of the ones they cannot.
 */
export async function listActivityHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    limit?: number;
    /**
     * Epoch ms: only lines whose time is at or after this. The map's "Today"
     * and "This week" replay. With it and no `limit`, every such line the file
     * keeps (at most `MAX_ENTRIES`, about three months of a busy context) —
     * the default of 50 would cut a busy week short.
     */
    since?: number;
  },
): Promise<ActivityEntry[]> {
  const actorUserId: Id<"users"> = await callerId(ctx);
  const { scope, grantedNames } = await ctx.runQuery(
    internal.functions.files.authorizeFileAccess,
    { actorUserId, workspaceId: args.workspaceId, minimum: "member" },
  );
  const result = await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    operation: { kind: "readActivity" },
  });
  if (result.kind !== "activity") return [];
  return activitySince(result.entries as ActivityEntry[], args);
}

/** The newest-first entries, cut by `since` and then by `limit`. */
export function activitySince(
  entries: ActivityEntry[],
  args: { limit?: number; since?: number },
): ActivityEntry[] {
  const since = args.since;
  const windowed =
    since === undefined || !Number.isFinite(since)
      ? entries
      : entries.filter((entry) => {
          const at = Date.parse(entry.at);
          return Number.isFinite(at) && at >= since;
        });
  const fallback = since === undefined ? 50 : MAX_ACTIVITY_ENTRIES;
  const limit = Math.max(1, Math.min(args.limit ?? fallback, MAX_ACTIVITY_ENTRIES));
  return windowed.slice(0, limit);
}

/** `MAX_ENTRIES` in `packages/shared/src/activity.cjs`: what the file keeps. */
const MAX_ACTIVITY_ENTRIES = 400;
