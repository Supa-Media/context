/**
 * The share links of a test world with no workspace object, answered from the rows Convex kept them in, as `collect.ts`,
 * `linkCatalog.ts`, `addresses.ts` and `seatNoteShares.ts` read them until the objects took them (2027-01). Loaded as
 * `functions/testShareLinks` (`test.setup.ts`); what the object itself answers is `apps/mcp/test/shareTokensInObjects.test.mjs`.
 */

import { v } from "convex/values";
import { internalMutation, internalQuery, type ActionCtx, type QueryCtx } from "../../_generated/server";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { hashToken } from "../../functions/lib/crypto";
import { DEFAULT_COLLECT_CAP, reachesNearCap } from "../../functions/lib/collectLimits";
import { isLive, shareStillStands } from "../../functions/lib/shares/standing";
import { entryPathNow } from "../../functions/lib/shares/objectEntry";
import { resolveAddressedUser } from "../../functions/lib/identities";
import { getMembership } from "../../functions/lib/workspaceAuth";
import { forwardedSince, ledgerOf, ledgerRows } from "../../functions/lib/smallData/forwarding";

const linkBy = { workspaceId: v.id("workspaces"), tokenHash: v.optional(v.string()), slug: v.optional(v.string()) };

const active = async (ctx: QueryCtx, workspaceId: Id<"workspaces">) =>
  await ctx.db.query("noteShares").withIndex("by_workspace_status", (q) => q.eq("workspaceId", workspaceId).eq("status", "active")).take(200);

async function standing(ctx: QueryCtx, { workspaceId, tokenHash, slug }: { workspaceId: Id<"workspaces">; tokenHash?: string; slug?: string }): Promise<Doc<"noteShares"> | null> {
  for (const row of await active(ctx, workspaceId)) {
    if (slug === undefined ? (await hashToken(row.token)) !== tokenHash : row.slug !== slug) continue;
    return row.recipientKind === "anyone" ? ((await shareStillStands(ctx, row, null, Date.now())) === null ? null : row) : isLive(row, Date.now()) ? row : null;
  }
  return null;
}

export const named = internalQuery({
  args: linkBy,
  handler: async (ctx, args) => (await standing(ctx, args))?.recipientKind ?? null,
});

export const open = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, { workspaceId }) => {
    const links = [];
    for (const row of await active(ctx, workspaceId)) {
      if (row.recipientKind === "anyone" && (row.entryKind ?? "note") === "note" && (await shareStillStands(ctx, row, null, Date.now())) !== null) links.push({ path: row.entryPath, token: row.token });
    }
    return links;
  },
});

export const form = internalQuery({
  args: linkBy,
  handler: async (ctx, args) => {
    const row = await standing(ctx, args);
    return row === null || row.recipientKind !== "anyone" || row.mode !== "collect" || row.entryKind === "folder" ? null : row;
  },
});

export const spend = internalMutation({
  args: { shareId: v.id("noteShares") },
  handler: async (ctx, { shareId }) => {
    const row = (await ctx.db.get(shareId))!;
    const cap = row.collectCap ?? DEFAULT_COLLECT_CAP;
    const collected = (row.collectCount ?? 0) + 1;
    if (collected > cap) return { taken: false, near: null };
    const near = row.collectNearCapAt === undefined && reachesNearCap(collected, cap);
    await ctx.db.patch(shareId, { collectCount: collected, ...(near ? { collectNearCapAt: Date.now() } : {}) });
    return { taken: true, near: near ? { sharedBy: row.createdBy as string, collected, cap } : null };
  },
});

export const cover = internalMutation({
  args: { workspaceId: v.id("workspaces"), noteId: v.string(), leaf: v.string() },
  handler: async (ctx, { workspaceId, noteId, leaf }) => {
    for (const row of await active(ctx, workspaceId)) if (row.entryNoteId === noteId) await ctx.db.patch(row._id, { pageCover: leaf });
  },
});

export const reaches = internalQuery({
  args: { workspaceId: v.id("workspaces"), ids: v.array(v.string()) },
  handler: async (ctx, { workspaceId, ids }) => {
    const named = new Set(ids);
    const ledger = ledgerOf(await ledgerRows(ctx.db, workspaceId));
    for (const row of await active(ctx, workspaceId)) {
      const moved = row.entryNoteId === undefined ? forwardedSince(ledger, row.entryPath, row.createdAt) : null;
      if (row.recipientKind === "members" || !isLive(row, Date.now()) || ![row.entryPath, row.entryNoteId, moved].some((id) => id && named.has(id))) continue;
      if (row.recipientKind === "anyone") return true;
      const userId = await resolveAddressedUser(ctx, { kind: row.recipientKind, value: row.recipient });
      if (userId === null || (await getMembership(ctx, workspaceId, userId)) === null) return true;
    }
    return false;
  },
});

/** The object's answers about share links, from the functions above. */
export function shareLinksStandIn(ctx: ActionCtx, workspaceId: Id<"workspaces">) {
  const links = internal.functions as unknown as { testShareLinks: Record<string, never> };
  const ask = async (name: string, args: Record<string, unknown> = {}) => await ctx.runQuery(links.testShareLinks[name], { workspaceId, ...args } as never);
  return {
    named: async ({ slug }: { slug: string }) => ({ served: true, audience: await ask("named", { slug }) }),
    public: async () => ({ served: true, links: await ask("open") }),
    cover: async (given: { noteId: string; leaf: string }) => (await ctx.runMutation(links.testShareLinks.cover, { workspaceId, ...given } as never), { served: true }),
    take: async (by: { tokenHash?: string; slug?: string }) => {
      const row = (await ask("form", by)) as Doc<"noteShares"> | null;
      const path = row === null ? null : await entryPathNow(ctx, { workspaceId, entryPath: row.entryPath, mintedAt: row.createdAt, ...(row.entryNoteId === undefined ? {} : { objectEntry: { noteId: row.entryNoteId, kind: "file" as const } }) });
      if (row === null || path === null) return { served: true, taken: null };
      const { taken, near } = (await ctx.runMutation(links.testShareLinks.spend, { shareId: row._id } as never)) as { taken: boolean; near: object | null };
      return { served: true, taken, ...(taken ? { path, slug: row.slug ?? null, near } : {}) };
    },
    linked: async (ids: string[]) => await ask("reaches", { ids }),
  };
}
