/**
 * Who a Lab caller is, for the Lab in Tex's Worker (the clean Tex/Context split, Dev, 2026-11-29). The Lab and its
 * data left the control plane, but grants and people did not, so Tex's Worker asks here with the caller's own token,
 * behind its own secret (`lib/gatewayRoutes/labWho.ts`):
 *
 *  - `who`: the person a live grant speaks for, their handle, and whether they develop on Tex;
 *  - `page`: that developer's own Tex page data (`texPage.ts` `pageForUser`), as `tex_dev page` answered;
 *  - `shared`: the chats people shared with the developers (`lib/texLabShared.ts`), as `tex_dev shared` answered, or,
 *    when Tex's Worker sends its live dev shares, exactly those (`devSharedChats`);
 *  - `chats`: a developer's own group chats, for the Lab's test-chat picker;
 *  - `toolStats`: the Lab's Tools tab and `tex_dev tool_stats`, counted from the turn log (`agentTurns`), which stays
 *    here; `tex_stats` is its route's own action (`lib/gatewayRoutes/labWho.ts`), since its spend is a fetch;
 *  - `allChats`: every Tex chat's ledger owner, for the gateway's counts-only door (`tex_lab_counts`, `tex_dev
 *    node_stats { all: true }`): asked by the gateway only, never answered to Tex's Worker.
 *
 * A developer is a live grant of an AI client of their own (never one of Context's `context_*` clients, which include
 * Tex's), whose person owns or edits the pinned context and is staff, the Lab's own door before it moved.
 *
 * `mine` asks the same of a signed-in session instead of a grant (Dev, 2026-11-29: the Lab at tex.lc/lab signs in with
 * tex.lc's own sign-in, not through the connect-an-app page). Tex's Worker calls it with the session's own token, so
 * Convex checks the session; it only ever answers about its caller. A session is the person themself, so the
 * own-AI-client rule has nothing to check; owner or editor of the pinned context, and staff, still hold.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalQuery, query, type QueryCtx } from "../_generated/server";
import { userIsStaff } from "./lib/admin";
import { getAuthUserId } from "./lib/signedIn";
import { resolveLiveGrant } from "./lib/controlPlane/liveGrants";
import { handleForUser } from "./lib/identities";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { devSharedChats, labReaches, ownGroupChats, sharedChats } from "./lib/texLabShared";
import { getMembership } from "./lib/workspaceAuth";
import { pageForUser } from "./texPage";
import { isIsolatedPreview } from "./lib/previewDeployment";
import { CONSOLE_CLIENT_ID } from "./agentGrant";
import { BOT_MAIL_NAME, BOT_RUNNER_CLIENT_PREFIX, isBotHelperClient } from "./lib/botRunGrants";
import { toolStatsReport } from "./lib/adminFns/texToolStats";
import { personalWorkspaceOf } from "./textLinks";

type Caller = { userId: Id<"users">; clientId: string };

function isBotRunnerClient(clientId: string): boolean {
  if (isBotHelperClient(clientId)) return true;
  return clientId.startsWith(BOT_RUNNER_CLIENT_PREFIX) && BOT_MAIL_NAME.test(clientId.slice(BOT_RUNNER_CLIENT_PREFIX.length));
}

async function callerOf(ctx: QueryCtx, hashedAccessToken: string): Promise<Caller | null> {
  const live = await resolveLiveGrant(ctx, hashedAccessToken);
  const userId = live?.grant.userId;
  if (!live || !userId) return null;
  return { userId, clientId: live.grant.clientId };
}

/**
 * Whether a caller develops on Tex: their own AI client, an owner or editor of the pinned context, and staff.
 * Autonomous bot runner grants (`context_bot_runner_<bot>`, SUPA-208) count too when their owning person passes
 * `editsPinnedAsStaff` (Dev, 2026-12-15: every staff MCP connection gets `tex_dev`, including autonomous bot seats).
 * On an isolated preview only, the app's own console grant counts too: that is the grant the Lab's preview workflow
 * mints for the fictional `alpha` persona (`packages/sandbox/src/lab-bridge.mjs`) to carry a preview test chat's calls,
 * and a preview holds only seeded data (Dev, 2026-12-13: every preview test chat was refused with 403 at this check).
 */
export async function developsOnTex(ctx: QueryCtx, caller: Caller): Promise<boolean> {
  if (
    caller.clientId.startsWith("context_") &&
    !isBotRunnerClient(caller.clientId) &&
    !(caller.clientId === CONSOLE_CLIENT_ID && isIsolatedPreview())
  ) {
    return false;
  }
  return await editsPinnedAsStaff(ctx, caller.userId);
}

/** An owner or editor of the pinned context, and staff. */
async function editsPinnedAsStaff(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const pinned = await pinnedContextWorkspace(ctx);
  if (pinned === null) return false;
  const membership = await getMembership(ctx, pinned._id, userId);
  if (membership === null || (membership.role !== "owner" && membership.role !== "editor")) return false;
  return await userIsStaff(ctx, userId);
}

export const who = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.union(
    v.object({ status: v.literal("ok"), userId: v.string(), handle: v.union(v.string(), v.null()), developer: v.boolean() }),
    v.object({ status: v.literal("refused") }),
  ),
  handler: async (ctx, { hashedAccessToken }) => {
    const caller = await callerOf(ctx, hashedAccessToken);
    if (caller === null) return { status: "refused" as const };
    return {
      status: "ok" as const,
      userId: caller.userId,
      handle: await handleForUser(ctx, caller.userId),
      developer: await developsOnTex(ctx, caller),
    };
  },
});

export async function developer(ctx: QueryCtx, hashedAccessToken: string): Promise<Id<"users"> | null> {
  const caller = await callerOf(ctx, hashedAccessToken);
  return caller !== null && (await developsOnTex(ctx, caller)) ? caller.userId : null;
}

export const page = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.any(),
  handler: async (ctx, { hashedAccessToken }) => {
    const userId = await developer(ctx, hashedAccessToken);
    return userId === null ? { status: "refused" } : await pageForUser(ctx, userId);
  },
});

const shareRows = v.optional(v.array(v.object({ key: v.string(), sharedAt: v.number(), until: v.number() })));

export const shared = internalQuery({
  // `said`: the yeses Tex's Worker keeps (the Tex/Context split; `lib/texLabShared.ts` `sharedChats`). None, none listed.
  // `shares`: Tex's live dev shares (`devSharedChats`), which are the whole list when sent.
  args: { hashedAccessToken: v.string(), said: v.optional(v.array(v.object({ userId: v.string(), sharedAt: v.number() }))), shares: shareRows },
  returns: v.any(),
  handler: async (ctx, { hashedAccessToken, said, shares }) => {
    const userId = await developer(ctx, hashedAccessToken);
    if (userId === null) return { status: "refused" };
    return { status: "ok", chats: shares !== undefined ? await devSharedChats(ctx, shares) : await sharedChats(ctx, userId, said) };
  },
});

/** A developer's own group chats, for the Lab's test-chat picker (`lib/texLabShared.ts` `ownGroupChats`). */
export const chats = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.any(),
  handler: async (ctx, { hashedAccessToken }) => {
    const userId = await developer(ctx, hashedAccessToken);
    return userId === null ? { status: "refused" } : { status: "ok", chats: await ownGroupChats(ctx, userId) };
  },
});

/** tex_dev `tool_stats`'s window: 1 to 90 days, 7 when none is given. */
export function toolStatsDays(days: unknown): number {
  if (typeof days !== "number" || !Number.isFinite(days)) return 7;
  return Math.min(90, Math.max(1, Math.floor(days)));
}

function filterArg(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed.slice(0, 200);
}

export const toolStats = internalQuery({
  args: { hashedAccessToken: v.string(), days: v.optional(v.any()), kind: v.optional(v.any()), model: v.optional(v.any()) },
  returns: v.any(),
  handler: async (ctx, { hashedAccessToken, days, kind, model }) => {
    const userId = await developer(ctx, hashedAccessToken);
    if (userId === null) return { status: "refused" };
    return { status: "ok", stats: await toolStatsReport(ctx, toolStatsDays(days), Date.now(), { kind: filterArg(kind), model: filterArg(model) }) };
  },
});

/**
 * Whether a developer's Lab reaches one chat's history (`lib/texLabShared.ts` `labReaches`), for the gateway's
 * read-only Lab ledger door. `{ status: "refused" }` for anyone not a developer and for every owner the Lab page does
 * not show them.
 */
export const reaches = internalQuery({
  args: {
    hashedAccessToken: v.string(),
    owner: v.object({ person: v.optional(v.string()), chat: v.optional(v.string()) }),
    said: v.optional(v.array(v.object({ userId: v.string(), sharedAt: v.number() }))),
    shares: shareRows,
  },
  returns: v.object({ status: v.union(v.literal("ok"), v.literal("refused")) }),
  handler: async (ctx, { hashedAccessToken, owner, said, shares }) => {
    const userId = await developer(ctx, hashedAccessToken);
    return { status: userId !== null && (await labReaches(ctx, userId, owner, said, shares)) ? ("ok" as const) : ("refused" as const) };
  },
});

/** The most chats `allChats` lists, newest first; `cut` says more were left out. */
export const MAX_ALL_CHATS = 200;

/**
 * Every Tex chat's ledger owner, for a developer (Sayo through Billy, 2026-12-04: "Yes to staff counts-only stats
 * across all chats"): each linked person's 1:1 (`{ person }`, their personal workspace) and each group chat Tex is in
 * (`{ chat }`, its key), newest first (a group by its last message, a 1:1 by its newest link), at most
 * `MAX_ALL_CHATS`. Only the gateway's counts door asks (`/gateway/tex/lab-all-chats`), and it never answers an owner
 * on: what leaves it is counts (`apps/mcp/src/tools/texLabCounts.js`). `refused` for anyone not a developer.
 */
export const allChats = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.any(),
  handler: async (ctx, { hashedAccessToken }) => {
    const userId = await developer(ctx, hashedAccessToken);
    if (userId === null) return { status: "refused" };
    const found: Array<{ at: number; group?: string; person?: Id<"users"> }> = [];
    for await (const group of ctx.db.query("textGroups")) found.push({ at: group.lastSeenAt, group: group.groupKey });
    const newestLink = new Map<Id<"users">, number>();
    for await (const link of ctx.db.query("phoneLinks")) newestLink.set(link.userId, Math.max(newestLink.get(link.userId) ?? 0, link.linkedAt));
    for (const [person, at] of newestLink) found.push({ at, person });
    found.sort((a, b) => b.at - a.at);
    // A 1:1's ledger is named by the person's own workspace, looked up only for the chats kept.
    const owners: Array<{ person: string } | { chat: string }> = [];
    for (const f of found.slice(0, MAX_ALL_CHATS)) {
      if (f.group !== undefined) owners.push({ chat: f.group });
      else if (f.person !== undefined) {
        const workspaceId = await personalWorkspaceOf(ctx, f.person);
        if (workspaceId !== null) owners.push({ person: workspaceId });
      }
    }
    return { status: "ok", owners, cut: found.length > MAX_ALL_CHATS };
  },
});

export const isDeveloper = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { hashedAccessToken }) => (await developer(ctx, hashedAccessToken)) !== null,
});

/** The signed-in session's own answer to `who`, for the Lab page on tex.lc (see the header). */
export const mine = query({
  args: {},
  returns: v.union(
    v.object({ status: v.literal("ok"), userId: v.string(), handle: v.union(v.string(), v.null()), developer: v.boolean() }),
    v.object({ status: v.literal("refused") }),
  ),
  handler: async (ctx) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return { status: "refused" as const };
    return { status: "ok" as const, userId, handle: await handleForUser(ctx, userId), developer: await editsPinnedAsStaff(ctx, userId) };
  },
});

/**
 * A developer's own 1:1 with Tex, for a Lab test chat run in Tex's Worker (2026-12-01, plan `tex-test-chats`): the
 * number they text from and their personal workspace, which Tex's Worker hands to the gateway's `/texts/session` as a
 * real text's chat does, so the test turn runs on their own texting grant. Only the caller's own: nothing in the body
 * names whose. `not_found` when they have no linked number or no personal workspace; `refused` for anyone not a
 * developer. The newest link wins when they have several.
 */
export const ownChat = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.union(
    v.object({ status: v.literal("ok"), phone: v.string(), personalWorkspaceId: v.string() }),
    v.object({ status: v.literal("not_found") }),
    v.object({ status: v.literal("refused") }),
  ),
  handler: async (ctx, { hashedAccessToken }) => {
    const userId = await developer(ctx, hashedAccessToken);
    if (userId === null) return { status: "refused" as const };
    const links = await ctx.db.query("phoneLinks").withIndex("by_user", (q) => q.eq("userId", userId)).take(20);
    const link = links.sort((a, b) => b.linkedAt - a.linkedAt)[0];
    const workspaceId = await personalWorkspaceOf(ctx, userId);
    if (link === undefined || workspaceId === null) return { status: "not_found" as const };
    return { status: "ok" as const, phone: link.phone, personalWorkspaceId: workspaceId };
  },
});

/**
 * Whose Tex line a connection is (`/agent-texts/own-line`, Dev, 2026-12-01): any live grant's person, their handle and
 * their newest linked number, so Tex's Worker can switch that person's own 1:1 between production and staging Tex
 * when one of their agents asks (`manage tex_line`). Unlike `ownChat` this answers any person, never a developer
 * check: it names only the caller's own number, and the bridge's roster (staff, or a tester's own yes) decides the
 * switch.
 */
export const ownLine = internalQuery({
  args: { hashedAccessToken: v.string() },
  returns: v.union(
    v.object({ status: v.literal("ok"), userId: v.string(), handle: v.union(v.string(), v.null()), phone: v.string() }),
    v.object({ status: v.literal("not_found") }),
    v.object({ status: v.literal("refused") }),
  ),
  handler: async (ctx, { hashedAccessToken }) => {
    const caller = await callerOf(ctx, hashedAccessToken);
    if (caller === null) return { status: "refused" as const };
    const links = await ctx.db.query("phoneLinks").withIndex("by_user", (q) => q.eq("userId", caller.userId)).take(20);
    const link = links.sort((a, b) => b.linkedAt - a.linkedAt)[0];
    if (link === undefined) return { status: "not_found" as const };
    return { status: "ok" as const, userId: caller.userId, handle: await handleForUser(ctx, caller.userId), phone: link.phone };
  },
});
