/**
 * Emptying the saved workspace lists. Nothing writes or reads them any more: each row goes when its own token's time is
 * up, as it always did, and the tables and this file go once they are empty.
 */

import type { MutationCtx } from "../../../_generated/server";

/** How many expired or pre-expiry rows one pass deletes. A full batch schedules another. */
const PRUNE_BATCH = 100;

async function dropToken(ctx: MutationCtx, hashedAccessToken: string, seen: Set<string>): Promise<void> {
  if (hashedAccessToken.length === 0 || seen.has(hashedAccessToken)) return;
  seen.add(hashedAccessToken);
  const row = await ctx.db
    .query("grantResolveCache")
    .withIndex("by_token", (q) => q.eq("hashedAccessToken", hashedAccessToken))
    .unique();
  const links = await ctx.db
    .query("grantResolveCacheWorkspaces")
    .withIndex("by_token", (q) => q.eq("hashedAccessToken", hashedAccessToken))
    .collect();
  for (const link of links) await ctx.db.delete(link._id);
  if (row !== null) await ctx.db.delete(row._id);
}

/**
 * Delete up to `limit` rows whose stored expiry has passed. Returns how many.
 *
 * A missing `expiresAt` is not an expiry. The test runtime's index can still
 * surface one from a range query; production does not. Either way only a
 * numeric expiry in the past is deleted here. Rows with no expiry are the
 * drain's job.
 */
async function pruneExpiredGrantCache(ctx: MutationCtx, limit: number): Promise<number> {
  const now = Date.now();
  const expired = await ctx.db
    .query("grantResolveCache")
    .withIndex("by_expires", (q) => q.lt("expiresAt", now))
    .take(limit);
  const seen = new Set<string>();
  let removed = 0;
  for (const row of expired) {
    if (typeof row.expiresAt !== "number" || row.expiresAt > now) continue;
    await dropToken(ctx, row.hashedAccessToken, seen);
    removed += 1;
  }
  return removed;
}

/**
 * The hourly pass, and the one that drains rows written before `expiresAt`
 * existed. Returns whether another pass should follow immediately.
 *
 * The drain reads rows with no `expiresAt` until a pass finds fewer than a
 * batch, then records that it finished (`grantResolveCacheDrain`). That scan
 * happens once. After it, only the expiry index is read.
 */
export async function pruneGrantResolveCache(ctx: MutationCtx): Promise<boolean> {
  const drain = (await ctx.db.query("grantResolveCacheDrain").take(1))[0] ?? null;
  let more = false;
  if (drain?.done !== true) {
    const undated = await ctx.db
      .query("grantResolveCache")
      .filter((q) => q.eq(q.field("expiresAt"), undefined))
      .take(PRUNE_BATCH);
    const seen = new Set<string>();
    for (const row of undated) await dropToken(ctx, row.hashedAccessToken, seen);
    if (undated.length === PRUNE_BATCH) more = true;
    else if (drain === null) await ctx.db.insert("grantResolveCacheDrain", { done: true });
    else await ctx.db.patch(drain._id, { done: true });
  }
  if ((await pruneExpiredGrantCache(ctx, PRUNE_BATCH)) === PRUNE_BATCH) more = true;
  return more;
}
