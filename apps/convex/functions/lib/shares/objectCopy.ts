/**
 * A share as its workspace object keeps it (`apps/mcp/src/workspaceStore/shareTokens.js` `checkShareRow`): the token's
 * sha256 and never the token (projects/off-convex/share-tokens-out.md, step 2; Seyi, 2026-12-10: share tokens move
 * off Convex).
 *
 * Only a live share is copied: a revoked or expired one is left out, so the copy's whole set is the live set and a
 * revoke reaches the object as the row's absence. A share with no `entryNoteId` (it predates the field and
 * `stampEntryNoteIds` has not reached it) is not copied and is counted: its link keeps resolving through Convex,
 * which still answers every link until the readers switch (step 4), so leaving it out breaks nothing.
 */

import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { flagOnFor } from "../featureFlags";
import { hashToken } from "../crypto";
import { isLive } from "./standing";

/** The flag that sends a share's workspace its copy whenever the share is made or revoked. Off by default. */
export const SHARE_TOKENS_IN_OBJECTS_FLAG = "shares.tokens-in-objects";

/** A link Convex minted: 32 random bytes in lowercase hex (`gatewayAuth.ts` `randomOpaqueToken`). */
const LEGACY_TOKEN = /^[0-9a-f]{64}$/;
/** A link minted to name its workspace (`shareTokens.js` `shareObjectToken`). */
const OBJECT_TOKEN = /^cst1\.[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{43}$/;

export type ShareObjectRow = {
  tokenHash: string;
  format: "legacy" | "object";
  shareId: string;
  entryNoteId: string;
  entryKind: "note" | "folder";
  recipientKind: Doc<"noteShares">["recipientKind"];
  recipient: string;
  recipientHeldSince: number | null;
  sharedBy: string;
  createdAt: number;
  expiresAt: number | null;
};

/** Why a share was left out of its copy, counted by reason. */
export type SkipReason = "not_live" | "no_note_id" | "token_shape";

/** The object's row for `share`, or why it is left out. The token is read only to hash it. */
export async function shareObjectRow(share: Doc<"noteShares">, now: number): Promise<{ row: ShareObjectRow } | { skipped: SkipReason }> {
  if (!isLive(share, now)) return { skipped: "not_live" };
  if (share.entryNoteId === undefined || share.entryNoteId === "") return { skipped: "no_note_id" };
  const format = LEGACY_TOKEN.test(share.token) ? "legacy" : OBJECT_TOKEN.test(share.token) ? "object" : null;
  if (format === null) return { skipped: "token_shape" };
  const addressed = share.recipientKind === "name" || share.recipientKind === "email";
  return {
    row: {
      tokenHash: await hashToken(share.token),
      format,
      shareId: String(share._id),
      entryNoteId: share.entryNoteId,
      entryKind: share.entryKind ?? "note",
      recipientKind: share.recipientKind,
      recipient: addressed ? share.recipient : "",
      recipientHeldSince: share.recipientHeldSince ?? null,
      sharedBy: String(share.createdBy),
      createdAt: share.createdAt,
      expiresAt: share.expiresAt ?? null,
    },
  };
}

/**
 * Behind `shares.tokens-in-objects`, for the person who made the change: schedule the share's workspace's copy.
 * Called after a share is made or revoked, in that mutation; a rolled-back write takes the schedule with it.
 */
export async function queueShareObjectCopy(ctx: MutationCtx, workspaceId: Id<"workspaces">, actorUserId: Id<"users">): Promise<boolean> {
  if (!(await flagOnFor(ctx, actorUserId, SHARE_TOKENS_IN_OBJECTS_FLAG))) return false;
  await ctx.scheduler.runAfter(0, internal.functions.shareObjectCopy.copyWorkspace, { workspaceId });
  return true;
}
