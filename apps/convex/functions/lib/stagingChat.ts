/**
 * Whether a group chat is staging Tex's simulated chat, and its home if so (Sayo via Billy, 2026-12-06, conditions 2 and
 * 3). `GatewayStaging` admits a group grant only on this word, and only reaching that one home
 * (`apps/mcp/src/http/stagingGroup.js`). Read when a chat's connection is made for its object (`accessHandOff/chatRows.ts`),
 * so it adds no Convex function (Convex keeps sign-in only; `projects/off-convex`), and only for the staging persona's own
 * grant, so no one else's resolve reads a row for it.
 */
import type { QueryCtx } from "../../_generated/server";
import { isFictionalPhone } from "./testAccounts";
import { chatHomeOf } from "./textGroupHome";
import { stagingDevelopersOf, stagingPersonaOf } from "./stagingPersona";
import type { Id } from "../../_generated/dataModel";

const TEXTS_GROUP_CLIENT_ID = "context_texts_group";
/** The staging door's own cap on named developers (`apps/mcp/src/http/stagingGroup.js`, condition 5). */
const MAX_LAB_DEVELOPERS = 2;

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

/**
 * A Lab test chat's group grant on staging (Dev, 2026-12-14: "Yes, Lab test grants only"): the chat's home,
 * `{ workspaceId, chatHome }`, when grant `grantId` is a Lab group grant (`textGroupLabSession.ts`: `context_texts_group`,
 * `texGroup.lab`) on chat `groupKey`, held by `userId`, a named staging developer (`TEX_STAGING_DEVELOPERS`, at most two)
 * who is one of the chat's people. Null for anything else or anything unreadable, which closes that door alone.
 * `TexMcpStaging` then admits it only reaching that one home (`apps/mcp/src/http/stagingGroup.js`). Read only for a named
 * developer's own grants, so no one else's resolve reads a row for it.
 */
export async function labChatHomeFor(
  ctx: QueryCtx,
  grantId: string,
  groupKey: string | undefined,
  userId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{ workspaceId: string; chatHome: string } | null> {
  try {
    if (groupKey === undefined) return null;
    const developers = stagingDevelopersOf(env);
    if (developers.length === 0 || developers.length > MAX_LAB_DEVELOPERS || !developers.some((d) => d.userId === userId)) return null;
    const grant = await ctx.db.get(grantId as Id<"oauthGrants">);
    if (grant === null || grant.status !== "active" || grant.userId !== userId || grant.clientId !== TEXTS_GROUP_CLIENT_ID) return null;
    if (grant.texGroup?.lab !== true || grant.texGroup.homeOnly !== true) return null;
    const row = await ctx.db.get(grant.texGroup.groupId);
    if (row === null || row.groupKey !== groupKey || !(row.homeUsers ?? []).includes(userId as Id<"users">)) return null;
    const home = await chatHomeOf(ctx, row._id);
    return home === null ? null : { workspaceId: home.workspaceId, chatHome: home.folder };
  } catch {
    return null;
  }
}
