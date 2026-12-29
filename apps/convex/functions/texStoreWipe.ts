/**
 * Tex's notes and a workspace's SearchStore copy wiped from Durable Objects
 * (decided by the owner, 2026-10-31;
 * `docs/decisions/texting-assistant/tex-durable-objects.md`).
 *
 * An owner is a person (`person:<workspaceId>`, their personal workspace) or
 * a group chat (`chat:<chatId>`). `wipeOwner` empties one of them through the
 * gateway's door (`lib/texStore.ts`), with a ticket that names only that owner,
 * and retries with backoff until it lands. Wiping an object that holds nothing
 * is a no-op. `wipeWorkspace` is the person case, kept for the workspace
 * cascade already scheduled in `account.ts`; it also wipes the workspace's
 * SearchStore copy of note text and indexes, which the Tex wipe does not reach
 * (SUPA-461, design.md section 2.6 R4; `lib/searchStoreWipe.ts`).
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, type ActionCtx } from "../_generated/server";
import { consoleSearchStoreWipe } from "./lib/searchStoreWipe";
import { consoleTexBuckets } from "./lib/texStore";

/**
 * Tries before the logs say it is stuck: about a day with the backoff below, then every six hours, as a
 * managed bucket's erasure does (`managedErasure.ts`): the workspace is gone, so nobody else would ask again.
 */
const SAY_STUCK_AFTER = 12;

/** One minute, doubling, at most six hours. */
function backoffMs(attempt: number): number {
  return Math.min(60_000 * 2 ** attempt, 6 * 60 * 60 * 1000);
}

/** Only this workspace's own person object, or a group chat's (any chat, as the ticket's `mint` allows). */
function isWipeable(owner: string, workspaceId: Id<"workspaces">): boolean {
  if (owner.startsWith("person:")) return owner === `person:${workspaceId}`;
  return /^chat:[A-Za-z0-9_-]{1,64}$/.test(owner);
}

/** One Tex object's wipe; `true` when it landed or there is no Tex store to reach. */
async function wipeTexOwner(ctx: ActionCtx, owner: string, workspaceId: Id<"workspaces">, attempt: number): Promise<boolean> {
  if (!isWipeable(owner, workspaceId)) return true;
  const scope = owner.startsWith("chat:") ? "chat" : "person";
  const buckets = consoleTexBuckets(ctx, workspaceId, { ticketOwners: [owner] });
  // A deployment that cannot reach a gateway has no Tex objects either: nothing was ever kept in one.
  if (buckets === null) return true;
  try {
    await buckets(owner).wipe();
    console.log(JSON.stringify({ event: "tex_store_wiped", workspaceId, scope }));
    return true;
  } catch {
    if (attempt + 1 >= SAY_STUCK_AFTER) console.error(JSON.stringify({ event: "tex_store_wipe_failed", workspaceId, scope, attempts: attempt + 1 }));
    return false;
  }
}

/** One workspace's SearchStore wipe; `true` when the copy is verified empty or there is no SearchStore to reach. */
async function wipeSearchStore(ctx: ActionCtx, workspaceId: Id<"workspaces">, attempt: number): Promise<boolean> {
  const run = consoleSearchStoreWipe(ctx, workspaceId);
  // A deployment that cannot reach a gateway has no SearchStore objects either: nothing was ever kept in one.
  if (run === null) return true;
  try {
    const answer = await run();
    if (answer.empty !== true) throw new Error("SEARCH_STORE_NOT_EMPTY");
    console.log(JSON.stringify({ event: "search_store_wiped", workspaceId }));
    return true;
  } catch {
    if (attempt + 1 >= SAY_STUCK_AFTER) console.error(JSON.stringify({ event: "search_store_wipe_failed", workspaceId, attempts: attempt + 1 }));
    return false;
  }
}

export const wipeOwner = internalAction({
  args: { owner: v.string(), workspaceId: v.id("workspaces"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { owner, workspaceId, attempt }) => {
    if (await wipeTexOwner(ctx, owner, workspaceId, attempt)) return null;
    await ctx.scheduler.runAfter(backoffMs(attempt), internal.functions.texStoreWipe.wipeOwner, { owner, workspaceId, attempt: attempt + 1 });
    return null;
  },
});

export const wipeWorkspace = internalAction({
  args: { workspaceId: v.id("workspaces"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, attempt }) => {
    // Each wipe is idempotent, so a retry of one after the other landed is a no-op.
    const tex = await wipeTexOwner(ctx, `person:${workspaceId}`, workspaceId, attempt);
    const search = await wipeSearchStore(ctx, workspaceId, attempt);
    if (!tex || !search) {
      await ctx.scheduler.runAfter(backoffMs(attempt), internal.functions.texStoreWipe.wipeWorkspace, { workspaceId, attempt: attempt + 1 });
    }
    return null;
  },
});
