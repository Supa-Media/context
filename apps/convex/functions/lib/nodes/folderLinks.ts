/** Queues the files a move carried, whose links and whose readers' pins and recents follow behind it (`functions/linkRepairs.ts`). */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";

/** Files one entry carries: a page of a move, well inside one rewrite's reach. */
export const REPAIR_PAIRS = 200;

/**
 * Queue the files a move carried, a page to an entry, and start a pass. A move of nothing queues nothing.
 * `inbound` follows only the links to the files, never the ones inside them. `places`: the moves as they were made, for
 * members' pins and recents, carried by the first entry.
 */
export async function queueFileLinks(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  pairs: readonly { from: string; to: string }[],
  now: number,
  inbound = false,
  places: readonly { from: string; to: string }[] = [],
): Promise<void> {
  const moved = pairs.filter((entry) => entry.from !== entry.to);
  if (moved.length === 0) return;
  for (let at = 0; at < moved.length; at += REPAIR_PAIRS) {
    await ctx.db.insert("linkRepairs", { workspaceId, pairs: moved.slice(at, at + REPAIR_PAIRS), attempts: 0, createdAt: now, ...(inbound ? { inbound: true as const } : {}), ...(at === 0 && places.length > 0 ? { places: [...places] } : {}) });
  }
  await ctx.scheduler.runAfter(0, internal.functions.linkRepairs.repairWorkspace, { workspaceId });
}
