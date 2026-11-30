/**
 * Context's side of Tex's self-review, since the Tex/Context split (2026-11-30; Architect: Tex owns the rows, the tier
 * rule and the note text, Context answers facts only).
 *
 * Tex's Worker keeps each person's yes to sharing their finished conversations and every scores row in its own object
 * (`TexLabData`), decides what a review may carry, and renders its notes. What it asks of Context, here:
 *
 *   - **The conversation's facts** (`conversationFacts`): its people by id, each with whether they are on the team
 *     (a member of the pinned workspace, `@context-lc`, or staff), whether the sender's account is new, and what its
 *     turns cost. Nothing else about anybody.
 *   - **The filing** (`reviewFiling`, `claimReviewNote`): where a note goes in the pinned context and the handles a
 *     full review names, which Context puts in itself, so none leaves Context but into that note.
 *   - **The texted switch's facts** (`textsSharingFacts`).
 */

import { accountForPhone } from "./lib/identities";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { userIsStaff } from "./lib/admin";
import { usernameOf } from "./lib/adminFns/people";
import { TEXTS_CLIENT_ID } from "./lib/feedback/agentReport";
import { isThinkingModel } from "./lib/jev/models";
import { reviewFolder } from "./lib/feedback/texReviewNote";
import { folderJobsOf } from "./lib/nodes/folderJobs";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { guestNamesIn } from "./lib/pinnedReaders";
import { getMembership } from "./lib/workspaceAuth";
import { consumeRateLimit } from "./lib/rateLimit";
import { MAX_GROUP_PARTICIPANTS, TEXTS_GROUP_CLIENT_ID } from "./textGroups";
import { isPhoneNumber } from "./textLinks";

/** A busy hour of texting ends a few conversations; this only stops a loop. */
const REVIEWS_PER_HOUR = 30;
/** One rate-limit window for the review notes. */
const REVIEW_WINDOW_MS = 60 * 60 * 1000;
/** An account younger than this is `new` on the dashboard. */
const NEW_ACCOUNT_MS = 7 * 24 * REVIEW_WINDOW_MS;
/** A conversation's turns are its grant's newest, and never older than this. */
const CONVERSATION_SPAN_MS = 24 * REVIEW_WINDOW_MS;

/**
 * The facts a review in Tex's Worker decides on, from the grant that sent it (the Tex/Context split, 2026-11-30;
 * Architect's limits): the conversation's people, each by id with whether they are on the team, whether the sender's
 * account is new, what the conversation's turns cost, and whether there is a pinned context to file into. Tex keeps the
 * sharing yeses and decides the tier. Nothing else about anybody: no handle, no phone, no workspace.
 */
export const conversationFacts = internalQuery({
  args: { grantId: v.id("oauthGrants"), texts: v.optional(v.number()), now: v.number() },
  returns: v.union(
    v.null(),
    v.object({
      kind: v.union(v.literal("one"), v.literal("group")),
      sender: v.object({ userId: v.id("users"), team: v.boolean(), new: v.boolean() }),
      people: v.array(v.object({ userId: v.id("users"), team: v.boolean() })),
      spend: v.object({ costMicroUsd: v.optional(v.number()), thought: v.optional(v.boolean()) }),
      filing: v.boolean(),
    }),
  ),
  handler: async (ctx, { grantId, texts, now }) => {
    const grant = await ctx.db.get(grantId);
    if (grant === null || grant.status !== "active") return null;
    let kind: "one" | "group";
    let everyone: Id<"users">[];
    if (grant.clientId === TEXTS_CLIENT_ID) {
      kind = "one";
      everyone = [grant.userId];
    } else if (grant.clientId === TEXTS_GROUP_CLIENT_ID && grant.texGroup !== undefined) {
      kind = "group";
      everyone = [grant.userId, ...grant.texGroup.coViewerIds];
    } else {
      return null;
    }
    const pinned = await pinnedContextWorkspace(ctx);
    const people = [];
    for (const userId of [...new Set(everyone)].slice(0, MAX_GROUP_PARTICIPANTS + 1)) people.push({ userId, team: await onTheTeam(ctx, pinned?._id ?? null, userId) });
    const user = await ctx.db.get(grant.userId);
    const sender = { userId: grant.userId, team: people.find((person) => person.userId === grant.userId)?.team ?? false, new: user !== null && now - user._creationTime < NEW_ACCOUNT_MS };
    const spend = texts !== undefined && Number.isInteger(texts) && texts > 0 ? await conversationSpend(ctx, grantId, Math.min(texts, 40), now) : {};
    return { kind, sender, people, spend, filing: pinned !== null };
  },
});

/** Where a review's notes go, and the people a full review names, for the filing (`gatewayRoutes/texReview.ts`). */
export const reviewFiling = internalQuery({
  args: { grantId: v.id("oauthGrants") },
  returns: v.union(v.null(), v.object({ userId: v.id("users"), people: v.array(v.string()), destination: v.object({ workspaceId: v.id("workspaces"), folder: v.string(), pinReaders: v.array(v.string()) }) })),
  handler: async (ctx, { grantId }) => {
    const grant = await ctx.db.get(grantId);
    if (grant === null || grant.status !== "active") return null;
    const everyone = grant.clientId === TEXTS_CLIENT_ID ? [grant.userId] : grant.clientId === TEXTS_GROUP_CLIENT_ID && grant.texGroup !== undefined ? [grant.userId, ...grant.texGroup.coViewerIds] : null;
    if (everyone === null) return null;
    const pinned = await pinnedContextWorkspace(ctx);
    if (pinned === null) return null;
    const people: string[] = [];
    for (const userId of [...new Set(everyone)]) {
      const handle = await usernameOf(ctx, userId);
      if (handle !== null) people.push(handle);
    }
    return {
      userId: grant.userId,
      people,
      destination: { workspaceId: pinned._id, folder: reviewFolder((await folderJobsOf(ctx.db, pinned._id)).jobs.areas ?? null), pinReaders: await guestNamesIn(ctx, pinned._id) },
    };
  },
});

/** One note filed for a review, counted against the grant's person, so a loop cannot fill the pinned context. */
export const claimReviewNote = internalMutation({
  args: { userId: v.id("users"), note: v.union(v.literal("scores"), v.literal("review")) },
  returns: v.null(),
  handler: async (ctx, { userId, note }) => {
    await consumeRateLimit(ctx, { key: `tex.review.note.${note}:${userId}`, limit: REVIEWS_PER_HOUR, windowMs: REVIEW_WINDOW_MS });
    return null;
  },
});

/**
 * The team is whoever has a membership row in the pinned workspace (the owner's
 * rule, 2026-10-24: "go based off of who has context-lc workspace access"), and
 * staff. Reaching it through the pin, as every account does, is not a row.
 */
export async function onTheTeam(ctx: QueryCtx, pinned: Id<"workspaces"> | null, userId: Id<"users">): Promise<boolean> {
  if (pinned !== null && (await getMembership(ctx, pinned, userId)) !== null) return true;
  return await userIsStaff(ctx, userId);
}

/**
 * What a conversation's turns cost and whether any thought: the grant's
 * newest `texts` turns from the last day. A turn from before costs were kept
 * adds nothing; none found leaves both out rather than claiming zero.
 */
async function conversationSpend(
  ctx: Pick<QueryCtx, "db">,
  grantId: Id<"oauthGrants">,
  texts: number,
  now: number,
): Promise<{ costMicroUsd?: number; thought?: boolean }> {
  const turns = await ctx.db
    .query("agentTurns")
    .withIndex("by_grant_at", (q) => q.eq("grantId", grantId).gt("at", now - CONVERSATION_SPAN_MS))
    .order("desc")
    .take(texts);
  if (turns.length === 0) return {};
  return {
    costMicroUsd: turns.reduce((sum, turn) => sum + (turn.costMicroUsd ?? 0), 0),
    thought: turns.some((turn) => (turn.models ?? []).some((used) => isThinkingModel(used.model)) || isThinkingModel(turn.model)),
  };
}

/**
 * What a texted yes, no or question needs from Context once Tex keeps the yeses (the Tex/Context split, 2026-11-30;
 * Architect's limits): the texter's account by id and whether they are on the team, and, in a group chat, each other
 * person's account by id (null when the number is not linked) and whether they are on the team. Nothing else about
 * anybody. Tex sets and reads the yes itself.
 */
export const textsSharingFacts = internalQuery({
  args: { phone: v.string(), participants: v.optional(v.array(v.string())) },
  returns: v.union(
    v.object({ status: v.literal("unlinked") }),
    v.object({
      status: v.literal("ok"),
      userId: v.id("users"),
      team: v.boolean(),
      participants: v.optional(v.array(v.object({ userId: v.union(v.id("users"), v.null()), team: v.boolean() }))),
    }),
  ),
  handler: async (ctx, { phone, participants }) => {
    const userId = await linkedUser(ctx, phone);
    if (userId === null) return { status: "unlinked" as const };
    const pinned = (await pinnedContextWorkspace(ctx))?._id ?? null;
    const team = await onTheTeam(ctx, pinned, userId);
    if (participants === undefined) return { status: "ok" as const, userId, team };
    const others = [];
    for (const other of [...new Set(participants)].slice(0, MAX_GROUP_PARTICIPANTS)) {
      const user = await linkedUser(ctx, other);
      others.push({ userId: user, team: user === null ? false : await onTheTeam(ctx, pinned, user) });
    }
    return { status: "ok" as const, userId, team, participants: others };
  },
});

/** The account a number answers for: one lookup, a texted link or a confirmed sign-in (`lib/identities.ts`). */
async function linkedUser(ctx: Pick<QueryCtx, "db">, phone: string): Promise<Id<"users"> | null> {
  return isPhoneNumber(phone) ? await accountForPhone(ctx, phone) : null;
}
