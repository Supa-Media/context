/**
 * Where a share's note is now, asked of the workspace object, which holds the tree the note lives in.
 *
 * `authorizeShareRead` hands the note's id to the read action as `objectEntry`, since a query cannot call the object,
 * and this resolves it to the object's own live row of that kind. The answer is only a locator: the read that follows
 * still decides visibility at `team` scope from the live rows, and a path the object names is never forwarded through
 * the ledger (`byId`). Where the object cannot answer, the read is refused as not served; no other copy is read.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import type { Infer } from "convex/values";
import { objectPathOf } from "../nodes/objectFacts";
import { notServed, TreeUnbound } from "../nodes/treeGate";
import type { authorizeShareReadReturns } from "./recipients";

/** What `authorizeShareRead` answers for a share it found, with the object lookup not yet resolved. */
export type ShareGrant = Exclude<Infer<typeof authorizeShareReadReturns>, null>;

/** What finds a share's note. */
type Located = Pick<ShareGrant, "workspaceId" | "entryPath" | "mintedAt" | "objectEntry">;

/** The grant the read path works from: the same shape, with the entry resolved. */
export type ResolvedShareGrant = Omit<ShareGrant, "objectEntry"> & { byId: boolean };

/**
 * Resolve `grant.entryPath` through the object. A share with no id yet (`entryNote.ts` stamps it) keeps its minted
 * path for the ledger to forward, and so does one whose id no single live row holds.
 */
export async function withObjectEntry<Grant extends Located>(ctx: ActionCtx, grant: Grant): Promise<Omit<Grant, "objectEntry"> & { byId: boolean }> {
  const { objectEntry, ...rest } = grant;
  if (objectEntry === undefined) return { ...rest, byId: false };
  let path: string | null;
  try {
    path = await objectPathOf(ctx, grant.workspaceId, objectEntry.noteId, objectEntry.kind);
  } catch {
    const refusal = await notServed(ctx, grant.workspaceId);
    // With no storage at all, the read that follows says so in its own words.
    if (!(refusal instanceof TreeUnbound)) throw refusal;
    path = null;
  }
  return path === null ? { ...rest, byId: false } : { ...rest, entryPath: path, byId: true };
}

/**
 * Where a share's note is now, for a caller that writes to it. `null` where the share names a note by id and no live
 * row holds it: whatever is at its old path is another note, and nothing may be written there.
 */
export async function entryPathNow(ctx: ActionCtx, share: Located): Promise<string | null> {
  const found = await withObjectEntry(ctx, share);
  if (found.byId) return found.entryPath;
  if (share.objectEntry !== undefined) return null;
  const [path] = (await ctx.runQuery(internal.functions.smallData.forward, { workspaceId: share.workspaceId, paths: [share.entryPath], since: share.mintedAt })) as [string];
  return path;
}
