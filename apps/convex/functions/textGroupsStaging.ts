/**
 * Staging Tex's simulated group chats, the test-only `textGroups` rows marked `staging` (`lib/stagingPersona.ts`
 * `stagingBodyIsSimulatedGroup`; Billy's condition 2, 2026-12-06). `purge` removes them, a hundred a run, and touches
 * no other row: every real chat's row has no `staging`.
 */
import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { isFictionalPhone } from "./lib/testAccounts";
import { chatHomeOf } from "./lib/textGroupHome";

export const purge = internalMutation({
  args: {},
  returns: v.object({ removed: v.number(), more: v.boolean() }),
  handler: async (ctx) => {
    const rows = await ctx.db.query("textGroups").withIndex("by_staging", (q) => q.eq("staging", true)).take(101);
    for (const row of rows.slice(0, 100)) await ctx.db.delete(row._id);
    return { removed: Math.min(rows.length, 100), more: rows.length > 100 };
  },
});

/**
 * Whether the group row with this key is a simulated group's, marked `staging` when `/agent-texts/group` let it in
 * (`lib/stagingPersona.ts` `stagingBodyIsSimulatedGroupRow`). A real chat's row, or no row, is not.
 */
export const isStagingGroup = internalQuery({
  args: { groupKey: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { groupKey }) => {
    const row = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", groupKey)).first();
    return row?.staging === true;
  },
});

/** The fields of a `textGroups` row this reads. */
type StagingChatRow = { staging?: true; reachPeople?: readonly string[]; reachGuests?: readonly string[]; sponsorId?: string };

/**
 * Whether a group chat's row is staging-only for `userId` (Sayo's yes via Billy, 2026-12-06, conditions 2 and 3): marked
 * `staging`, every account in it (as of its last turn) and its sponsor that user, and every number without an account a
 * fictional 555-0100 to 555-0199. `GatewayStaging` admits that chat's grant only on this word (`gatewayRoutes/sessions.ts`).
 * Anything else, an unread field included, is not.
 */
export function stagingChatRowHolds(row: StagingChatRow | null, userId: string): boolean {
  if (row === null || row.staging !== true) return false;
  if (row.sponsorId !== undefined && row.sponsorId !== userId) return false;
  if (!(row.reachPeople ?? []).every((person: string) => person === userId)) return false;
  return (row.reachGuests ?? []).every((phone: string) => isFictionalPhone(phone));
}

/**
 * The staging-only chat's home for this key, `{ workspaceId, chatHome }`, when `stagingChatRowHolds`; otherwise null (no
 * row, not staging-only, or no home yet). The gateway admits the grant only on that one home (`gatewayRoutes/sessions.ts`).
 */
export const stagingChatHome = internalQuery({
  args: { groupKey: v.string(), userId: v.string() },
  returns: v.union(v.null(), v.object({ workspaceId: v.string(), chatHome: v.string() })),
  handler: async (ctx, { groupKey, userId }) => {
    const row = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", groupKey)).first();
    if (row === null || !stagingChatRowHolds(row, userId)) return null;
    const home = await chatHomeOf(ctx, row._id);
    return home === null ? null : { workspaceId: home.workspaceId, chatHome: home.folder };
  },
});
