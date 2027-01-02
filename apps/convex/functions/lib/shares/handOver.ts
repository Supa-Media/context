/**
 * A workspace's share links, given to the object that owns them from then on (SUPA-93;
 * `docs/decisions/privacy-and-sharing/share-links-in-objects.md`). The object asks once, through the gateway and with
 * the gateway's secret (`lib/gatewayRoutes/links.ts`), the first time anybody asks it about a link.
 */

import { ConvexError, v, type Infer } from "convex/values";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import type { Doc, Id } from "../../../_generated/dataModel";
import { findName } from "../nameClaims";
import { resolveAddressedUser } from "../identities";
import { isReservedReviewer } from "../reviewerAccount";
import { hasBlocked } from "../blocks";
import { hashToken } from "../crypto";
import { forwardedSince, ledgerOf, ledgerRows } from "../smallData/forwarding";

/** Far past the hundred live links a mint allows (`MAX_ACTIVE_SHARES`). */
const MOST = 1_000;

const personValidator = v.object({ kind: v.union(v.literal("user"), v.literal("email")), id: v.string() });

/** One link as it is handed over. Its token never is: only the hash it opens by. */
const handedValidator = v.object({
  legacyHash: v.string(),
  entryId: v.union(v.string(), v.null()),
  entryPath: v.string(),
  entryKind: v.union(v.literal("note"), v.literal("folder")),
  audience: v.union(v.literal("members"), v.literal("anyone"), v.literal("named")),
  /** Who a `named` link opened for, or null where it would have opened for nobody. */
  person: v.union(personValidator, v.null()),
  /** What the owner typed for a `named` link, `@name` or an address, for their own list. */
  recipient: v.union(v.string(), v.null()),
  sharedBy: v.id("users"),
  createdAt: v.number(),
  expiresAt: v.union(v.number(), v.null()),
  title: v.union(v.string(), v.null()),
  showTitle: v.boolean(),
  slug: v.union(v.string(), v.null()),
  cover: v.union(v.string(), v.null()),
  collect: v.union(v.literal(true), v.null()),
  collected: v.number(),
  cap: v.union(v.number(), v.null()),
  nearCapAt: v.union(v.number(), v.null()),
});
export type HandedLink = Infer<typeof handedValidator>;

export const handOverArgs = { workspaceId: v.string() };
export const handOverReturns = v.array(handedValidator);

/**
 * Every live link of a workspace, oldest first, ended here in the same transaction: `moved` is not `active`, so each
 * read, change and answer that goes through Convex refuses it from then on, and no link is ever live in two places. The
 * rows stay. Those already moved are given again, for an object whose answer was lost; once it has them it never asks.
 */
export async function handOverHandler(ctx: MutationCtx, args: { workspaceId: string }): Promise<HandedLink[]> {
  const workspaceId = ctx.db.normalizeId("workspaces", args.workspaceId);
  if (workspaceId === null) return [];
  const now = Date.now();
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null) return [];
  // From here on none is made here either (`refuseOnceMoved`), one for a workspace that had none included.
  if (workspace.linksMovedAt === undefined) await ctx.db.patch(workspaceId, { linksMovedAt: now });
  const rows: Doc<"noteShares">[] = [];
  for (const status of ["moved", "active"] as const) {
    rows.push(...(await ctx.db.query("noteShares").withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", status)).take(MOST + 1)));
  }
  // All of them or none: some left behind would open in neither place.
  if (rows.length > MOST) throw new Error("too many links to hand over at once");
  rows.sort((a, b) => a._creationTime - b._creationTime);
  const ledger = ledgerOf(await ledgerRows(ctx.db, workspaceId));
  const links: HandedLink[] = [];
  for (const row of rows) {
    if (row.status === "active") await ctx.db.patch(row._id, { status: "moved" });
    if (row.expiresAt !== undefined && row.expiresAt <= now) continue;
    links.push(await handed(ctx, row, ledger));
  }
  return links;
}

async function handed(ctx: MutationCtx, row: Doc<"noteShares">, ledger: ReturnType<typeof ledgerOf>): Promise<HandedLink> {
  const named = row.recipientKind === "name" || row.recipientKind === "email";
  const collect = row.mode === "collect" && row.recipientKind === "anyone" && row.entryKind !== "folder";
  return {
    legacyHash: await hashToken(row.token),
    entryId: row.entryNoteId ?? null,
    // For a link that never learned its note's id: where the note has gone since, as `readPath.ts` followed it. One
    // moved away to nowhere the ledger knows keeps the path it was made on, which names nothing by then.
    entryPath: row.entryNoteId === undefined ? (forwardedSince(ledger, row.entryPath, row.createdAt) ?? row.entryPath) : row.entryPath,
    entryKind: row.entryKind ?? "note",
    audience: named ? "named" : row.recipientKind === "anyone" ? "anyone" : "members",
    person: named ? await personFor(ctx, row) : null,
    recipient: named ? (row.recipientKind === "name" ? `@${row.recipient}` : row.recipient) : null,
    sharedBy: row.createdBy,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt ?? null,
    title: row.previewTitle ?? null,
    showTitle: row.titleInPreview,
    slug: row.slug ?? null,
    cover: row.pageCover ?? null,
    collect: collect ? true : null,
    collected: row.collectCount ?? 0,
    cap: row.collectCap ?? null,
    nearCapAt: row.collectNearCapAt ?? null,
  };
}

/** Who a link made for one person opens for, by the rules it opened by (`shareStillStands`), or null for nobody. */
async function personFor(ctx: QueryCtx, row: Doc<"noteShares">): Promise<HandedLink["person"]> {
  const kind = row.recipientKind;
  if (kind !== "name" && kind !== "email") return null;
  if (kind === "name" && row.recipientHeldSince !== undefined && (await findName(ctx, row.recipient))?.claimedAt !== row.recipientHeldSince) return null;
  const userId = await resolveAddressedUser(ctx, { kind, value: row.recipient });
  if (userId === null) return kind === "email" ? { kind, id: row.recipient } : null;
  if (await hasBlocked(ctx, userId, row.createdBy)) return null;
  return (await isReservedReviewer(ctx, userId)) ? null : { kind: "user", id: userId };
}

/** A link made here once the object has them would be one nobody carries. Only an app from before the move asks. */
export async function refuseOnceMoved(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<void> {
  if ((await ctx.db.get(workspaceId))?.linksMovedAt !== undefined) throw new ConvexError({ code: "APP_TOO_OLD", message: "Reload Context to share a link." });
}
