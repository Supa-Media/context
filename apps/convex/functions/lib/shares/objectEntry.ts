/**
 * Where a share's note is now, asked of the workspace object, which holds the tree the note lives in.
 *
 * `authorizeShareRead` hands the note's id to the read action as `objectEntry`, since a query cannot call the object,
 * and this resolves it to the object's own live row of that kind. The answer is only a locator: the read that follows
 * still decides visibility at `team` scope from the live rows, and a path the object names is never forwarded through
 * the ledger (`byId`). Where the object cannot answer, the read is refused as not served; no other copy is read.
 */

import type { ActionCtx } from "../../../_generated/server";
import type { Infer } from "convex/values";
import { objectPathOf } from "../nodes/objectFacts";
import { notServed, TreeUnbound } from "../nodes/treeGate";
import type { authorizeShareReadReturns } from "./recipients";

/** What `authorizeShareRead` answers for a share it found, with the object lookup not yet resolved. */
export type ShareGrant = Exclude<Infer<typeof authorizeShareReadReturns>, null>;

/** The grant the read path works from: the same shape, with the entry resolved. */
export type ResolvedShareGrant = Omit<ShareGrant, "objectEntry"> & { byId: boolean };

/**
 * Resolve `grant.entryPath` through the object. A share with no id yet (`entryNote.ts` stamps it) keeps its minted
 * path for the ledger to forward, and so does one whose id no single live row holds.
 */
export async function withObjectEntry(ctx: ActionCtx, grant: ShareGrant): Promise<ResolvedShareGrant> {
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
