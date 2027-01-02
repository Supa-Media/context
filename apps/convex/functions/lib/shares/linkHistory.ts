/**
 * A share link's change, as the workspace's object tells it (`apps/mcp/src/workspaceStore/accessWatch.js`), kept as one
 * line of the workspace's history, which is still here. The object has already made the change, and only an owner of its
 * own could ask for it, so nothing is judged again. The words are the ones these lines had when Convex made the change.
 */

import { v, type Infer } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { recordAudit } from "../audit";
import { hashToken, TOKEN_HASH_PATTERN } from "../crypto";

export const linkChangeValidator = v.object({
  op: v.literal("share_link"),
  did: v.union(v.literal("made"), v.literal("ended"), v.literal("named"), v.literal("unnamed"), v.literal("collecting"), v.literal("closed")),
  by: v.string(),
  at: v.number(),
  path: v.string(),
  entryId: v.optional(v.string()),
  audience: v.union(v.literal("members"), v.literal("anyone"), v.literal("named")),
  entryKind: v.union(v.literal("note"), v.literal("folder")),
  collect: v.boolean(),
  /** When the link was made, which finds the row it was here before it moved. */
  madeAt: v.number(),
  recipient: v.optional(v.string()),
  /** The sha256 of the token it opened by before it moved, for one that did. */
  legacyHash: v.optional(v.string()),
  slug: v.optional(v.string()),
});
type LinkChange = Infer<typeof linkChangeValidator>;

const AUDIENCES = { members: "Anyone with access", anyone: "Anyone with the link" } as const;
const ACTIONS = { ended: "share.revoked", named: "share.slug.claimed", unnamed: "share.slug.released", collecting: "share.collect.opened", closed: "share.collect.closed" } as const;
/** The lines a repeat could be among: the object sends each change twice at most, a moment apart. */
const RECENT = 20;

/** `false` for a change already written, which the object sends again when it heard no answer. */
export async function recordLinkChange(ctx: MutationCtx, workspaceId: Id<"workspaces">, change: LinkChange, actor: Id<"users"> | null): Promise<boolean> {
  const action = change.did !== "made" ? ACTIONS[change.did] : change.audience === "members" ? "share.team.created" : "share.link.created";
  const recent = await ctx.db
    .query("auditEvents")
    .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId))
    .order("desc")
    .take(RECENT);
  if (recent.some((line) => line.action === action && line.details?.changedAt === change.at && line.paths[0] === change.path)) return false;
  if (change.did === "ended") await endMoved(ctx, workspaceId, change);
  const recipient = change.recipient ?? (change.audience === "named" ? undefined : AUDIENCES[change.audience]);
  await recordAudit(ctx, {
    workspaceId,
    actorUserId: actor ?? undefined,
    action,
    paths: [change.path],
    details: {
      ...(change.did === "ended" && recipient !== undefined ? { recipient } : {}),
      ...(change.slug === undefined ? {} : { slug: change.slug }),
      ...(change.did === "made" ? { entryKind: change.entryKind, ...(change.collect ? { mode: "collect" } : {}) } : {}),
      audience: change.audience,
      changedAt: change.at,
      via: "object",
    },
  });
  return true;
}

/** Its row from before it moved, which still lists a link made for one person under "Shared with me" (`./recipients.ts`). */
async function endMoved(ctx: MutationCtx, workspaceId: Id<"workspaces">, { legacyHash, madeAt }: LinkChange): Promise<void> {
  if (legacyHash === undefined || !TOKEN_HASH_PATTERN.test(legacyHash)) return;
  const rows = await ctx.db
    .query("noteShares")
    .withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "moved"))
    .take(1_000);
  for (const row of rows) {
    if (row.createdAt !== madeAt || (await hashToken(row.token)) !== legacyHash) continue;
    await ctx.db.patch(row._id, { status: "revoked", revokedAt: Date.now() });
  }
}
