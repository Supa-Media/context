/**
 * Where a share's note is now, asked of the workspace object first.
 *
 * Behind `files.share-cards-in-objects`. With the flag on, `authorizeShareRead` does not read Convex's `nodes` copy
 * to find the note (`entryNote.ts`); it hands the note's id to the read action as `objectEntry`, and this resolves it:
 * the object's own live row of that kind, which is the tree the reader's note actually lives in now. A query cannot
 * call the object, so the answer is taken here, in the action, and never in the query.
 *
 * The object's answer is only a locator, exactly as Convex's was. The read that follows still decides visibility at
 * `team` scope from the live rows, and a path the object names is never forwarded through the ledger (`byId`), the
 * same as one Convex resolved by id. When the object cannot answer (not on its object, the object behind, the call
 * failing), Convex answers as it always did, so the flag changes where the answer is read, never what it is.
 */

import type { ActionCtx } from "../../../_generated/server";
import { internal } from "../../../_generated/api";
import type { Infer } from "convex/values";
import { objectTreeClient } from "../nodes/objectTreeStore";
import type { authorizeShareReadReturns } from "./recipients";

export { SHARE_CARDS_IN_OBJECTS_FLAG } from "./shareCardsFlag";

/** What `authorizeShareRead` answers for a share it found, with the object lookup not yet resolved. */
export type ShareGrant = Exclude<Infer<typeof authorizeShareReadReturns>, null>;

/** The grant the read path works from: the same shape as before, with the entry resolved. */
export type ResolvedShareGrant = Omit<ShareGrant, "objectEntry">;

/**
 * Resolve `grant.entryPath` and `grant.byId` through the workspace object, when the grant asks for it.
 *
 * A grant with no `objectEntry` (the flag off, or a row with no `entryNoteId`) is returned unchanged, so the flag-off
 * path is byte-identical. Otherwise the object is asked first: a served live path answers by id; a served null path
 * (no live row, or two) answers with the minted path for the ledger, exactly as `liveEntryOf` does. When the object
 * is not served or cannot be reached, Convex's `liveEntry` answers. `objectEntry` is removed from the result so the
 * read path never sees it.
 */
export async function withObjectEntry(ctx: ActionCtx, grant: ShareGrant): Promise<ResolvedShareGrant> {
  const { objectEntry, ...rest } = grant;
  if (objectEntry === undefined) return grant;

  const client = await objectTreeClientOrNull(ctx, grant.workspaceId);
  if (client !== null) {
    const answer = await client.shares.entry(objectEntry).catch(() => null);
    if (answer !== null && answer.served === true) {
      if (typeof answer.path === "string") return { ...rest, entryPath: answer.path, byId: true };
      // Null: no live row of that kind holds the id, or two do. The minted path goes to the ledger, as Convex's fallback does.
      return { ...rest, entryPath: grant.entryPath, byId: false };
    }
  }

  // The object cannot say (not on it, behind, or unreachable): Convex's copy answers, as it did before the flag.
  const live = await ctx.runQuery(internal.functions.shares.liveEntry, { shareId: grant.shareId });
  if (live === null) return { ...rest, entryPath: grant.entryPath, byId: false };
  return { ...rest, entryPath: live.path, byId: live.byId };
}

/** The object's client, or `null` where Convex must answer or the lookup itself fails. */
async function objectTreeClientOrNull(ctx: ActionCtx, workspaceId: ShareGrant["workspaceId"]) {
  try {
    return await objectTreeClient(ctx, workspaceId);
  } catch {
    return null;
  }
}
