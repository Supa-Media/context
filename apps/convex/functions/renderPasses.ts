import { v } from "convex/values";
import { internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { hashToken, TOKEN_HASH_PATTERN } from "./lib/crypto";
import { contextsForGrant, resolveLiveGrant } from "./lib/controlPlane/liveGrants";
import { tryConsumeRateLimit } from "./lib/rateLimit";

/**
 * A picture of any page of the app, as the person who asked sees it (Dev2, 2026-11-29: "a render page tool that just
 * returns a PNG of whatever page we have"). An AI connection calls `fetch` with `args: { render: true }`; the gateway
 * asks here for a pass, hands it to the page-picture browser (`infra/site-shots` `/app-shot`), and that browser opens
 * the real app, signs in with the pass, takes the picture and signs out.
 *
 * What the pass may do is kept narrow:
 *
 *  - **Only a connection that already sees what the app would show.** A live grant of one of the person's own AI
 *    connections, with `context:private`, covering the workspace asked about. Never one of Context's own clients
 *    (`context_*`: Tex, a group chat, a routine, a run), whose reach is narrower than the person's app.
 *  - **It is 256 bits, lives one minute, and is spent once.** Only its hash is kept. It travels gateway to browser by
 *    service binding and into the page by script, never in a URL, a log or a response to the caller.
 *  - **The session it makes is short.** The browser signs out after the picture; whatever it leaves is deleted here
 *    three minutes later (`purgeSession`), and its refresh token only ever lived in a browser that is closed.
 *  - **A budget per person**, so a runaway agent cannot keep a browser open on their account.
 */

export const RENDER_PASS_PROVIDER_ID = "render-pass";
export const RENDER_PASS_TTL_MS = 60 * 1000;
export const RENDER_PASSES_PER_HOUR = 60;
/** How long after a pass is spent its session is deleted, if the browser did not sign out. */
export const RENDER_SESSION_PURGE_MS = 3 * 60 * 1000;
/** Sessions of the person made this soon after a pass was spent are the pass's. */
export const RENDER_SESSION_WINDOW_MS = 5 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const PASS_SHAPE = /^[0-9a-f]{64}$/;

/** Whether a grant may have the app opened as its person: see the module comment. Pure, for the tests. */
export function mayRender(
  grant: { clientId: string; scopes: string[]; texGroup?: unknown },
  workspaces: Array<{ workspaceId: string; homeOnly?: true; setupOnly?: true }>,
  expectedWorkspaceId: string,
): boolean {
  if (grant.clientId.startsWith("context_")) return false;
  if (grant.texGroup !== undefined) return false;
  if (!grant.scopes.includes("context:private")) return false;
  const covered = workspaces.find((entry) => entry.workspaceId === expectedWorkspaceId);
  return covered !== undefined && covered.homeOnly !== true && covered.setupOnly !== true;
}

export const clearance = internalQuery({
  args: { hashedAccessToken: v.string(), expectedWorkspaceId: v.string() },
  returns: v.union(v.null(), v.object({ userId: v.id("users"), slug: v.string() })),
  handler: async (ctx, args) => {
    if (!TOKEN_HASH_PATTERN.test(args.hashedAccessToken)) return null;
    const live = await resolveLiveGrant(ctx, args.hashedAccessToken);
    if (live === null) return null;
    const workspaces = await contextsForGrant(ctx, live);
    if (!mayRender(live.grant, workspaces, args.expectedWorkspaceId)) return null;
    const slug = workspaces.find((entry) => entry.workspaceId === args.expectedWorkspaceId)!.slug;
    return { userId: live.grant.userId, slug };
  },
});

export const mint = internalMutation({
  args: { userId: v.id("users"), passHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { userId, passHash }) => {
    const allowed = await tryConsumeRateLimit(ctx, { key: `render.pass:${userId}`, limit: RENDER_PASSES_PER_HOUR, windowMs: HOUR_MS });
    if (!allowed) return false;
    await ctx.db.insert("renderPasses", { userId, passHash, expiresAt: Date.now() + RENDER_PASS_TTL_MS });
    return true;
  },
});

/** `auth.ts`'s provider: the pass's person, once, within its minute; `null` for anything else. */
export const spend = internalMutation({
  args: { passHash: v.string() },
  returns: v.union(v.null(), v.id("users")),
  handler: async (ctx, { passHash }) => {
    const row = await ctx.db
      .query("renderPasses")
      .withIndex("by_pass", (q) => q.eq("passHash", passHash))
      .unique();
    if (row === null) return null;
    await ctx.db.delete(row._id);
    const now = Date.now();
    if (row.expiresAt <= now) return null;
    await ctx.scheduler.runAfter(RENDER_SESSION_PURGE_MS, internal.functions.renderPasses.purgeSession, { userId: row.userId, spentAt: now });
    return row.userId;
  },
});

/** The session a spent pass made, if the browser did not sign out: the person's sessions begun in the pass's few seconds. */
export const purgeSession = internalMutation({
  args: { userId: v.id("users"), spentAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, spentAt }) => {
    for (const session of await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", userId))
      .order("desc")
      .take(50)) {
      if (session._creationTime < spentAt || session._creationTime > spentAt + RENDER_SESSION_WINDOW_MS) continue;
      for (const token of await ctx.db
        .query("authRefreshTokens")
        .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
        .take(100)) {
        await ctx.db.delete(token._id);
      }
      await ctx.db.delete(session._id);
    }
    return null;
  },
});

/** Hourly: passes nobody spent. */
export const purgeExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const row of await ctx.db
      .query("renderPasses")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", Date.now()))
      .take(200)) {
      await ctx.db.delete(row._id);
    }
    return null;
  },
});

/** A fresh pass, as hex. */
export function newRenderPass(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * `POST /gateway/render-pass`'s work: a pass for the token's person, and the workspace's name the app addresses it
 * by, or `null` for every refusal, so nothing here tells them apart.
 */
export async function mintRenderPass(
  ctx: ActionCtx,
  args: { accessToken: string; expectedWorkspaceId: string },
): Promise<{ pass: string; slug: string } | null> {
  const cleared: { userId: Id<"users">; slug: string } | null = await ctx.runQuery(internal.functions.renderPasses.clearance, {
    hashedAccessToken: await hashToken(args.accessToken),
    expectedWorkspaceId: args.expectedWorkspaceId,
  });
  if (cleared === null) return null;
  const pass = newRenderPass();
  const minted: boolean = await ctx.runMutation(internal.functions.renderPasses.mint, { userId: cleared.userId, passHash: await hashToken(pass) });
  return minted ? { pass, slug: cleared.slug } : null;
}

/** `auth.ts`'s check, typed here so `auth.ts` stays out of `api`'s inference. */
export async function spendRenderPass(ctx: ActionCtx, pass: unknown): Promise<Id<"users"> | null> {
  if (typeof pass !== "string" || !PASS_SHAPE.test(pass)) return null;
  return await ctx.runMutation(internal.functions.renderPasses.spend, { passHash: await hashToken(pass) });
}
