/**
 * Whether a group chat is staging Tex's simulated chat, and its home if so (Sayo via Billy, 2026-12-06, conditions 2 and
 * 3). `GatewayStaging` admits a group grant only on this word, and only reaching that one home
 * (`apps/mcp/src/http/stagingGroup.js`). Read inside `/gateway/session`'s own query (`controlPlane.resolveGatewaySession`),
 * so it adds no Convex function (Convex keeps sign-in only; `projects/off-convex`), and only for the staging persona's own
 * grant, so no one else's resolve reads a row for it.
 */
import type { QueryCtx } from "../../_generated/server";
import { isFictionalPhone } from "./testAccounts";
import { chatHomeOf } from "./textGroupHome";
import { stagingPersonaOf } from "./stagingPersona";

/** The fields of a `textGroups` row this reads. */
type StagingChatRow = { staging?: true; reachPeople?: readonly string[]; reachGuests?: readonly string[]; sponsorId?: string };

/**
 * Whether a chat's row is staging-only for `userId`: marked `staging`, every account in it (as of its last turn) and its
 * sponsor that user, and every number without an account a fictional 555-0100 to 555-0199. Anything else is not.
 */
export function stagingChatRowHolds(row: StagingChatRow | null, userId: string): boolean {
  if (row === null || row.staging !== true) return false;
  if (row.sponsorId !== undefined && row.sponsorId !== userId) return false;
  if (!(row.reachPeople ?? []).every((person: string) => person === userId)) return false;
  return (row.reachGuests ?? []).every((phone: string) => isFictionalPhone(phone));
}

/**
 * The staging-only chat's home, `{ workspaceId, chatHome }`, for a grant on chat `groupKey` acting as `userId`; null when
 * `userId` is not the staging persona, the chat is not staging-only for it, it has no home yet, or anything throws.
 */
export async function stagingChatHomeFor(ctx: QueryCtx, groupKey: string | undefined, userId: string, env: Record<string, string | undefined> = process.env): Promise<{ workspaceId: string; chatHome: string } | null> {
  try {
    if (groupKey === undefined || stagingPersonaOf(env)?.userId !== userId) return null;
    const row = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", groupKey)).first();
    if (row === null || !stagingChatRowHolds(row, userId)) return null;
    const home = await chatHomeOf(ctx, row._id);
    return home === null ? null : { workspaceId: home.workspaceId, chatHome: home.folder };
  } catch {
    return null;
  }
}
