/**
 * THE BUILT-IN MODEL: WHO MAY SPEND OURS, AND THE METER.
 *
 * The assistant runs on a model we pay for, for every workspace, up to 100
 * turns a day (decided by the owner, 2026-10-17: Tex is free, replacing
 * "Premium, capped" of 2026-10-06). It is the only model: people's own
 * Anthropic and OpenAI keys were deleted and are no longer used (the owner,
 * 2026-10-10; `providers.ts`).
 *
 * The gateway makes the model call, because the turn's tools run there. What it
 * may not do is decide whether the call is allowed: that is this file, through
 * the same Jev gate, switches and `jevUsage` meter every other paid inference
 * feature uses (`lib/jev/`). So the kill switch for this is
 * `admin.setJevSwitch({ feature: "assistant", off: true })`, like the rest.
 * That stops people's own turns only. Bots that run on Tex have a switch of
 * their own, `feature: "botRun"` (`BOT_RUN_FEATURE`): to stop both, turn off
 * both, or `"*"` for every feature.
 *
 * Only a grant for the texting client or the routine runner may start one: a
 * routine is the same assistant answering on a schedule instead of a text, and
 * is counted against the same cap on the workspace it runs in, and so is Tex's
 * nightly dream (Tex's own schedule), one turn a night, and its daytime check-in
 * (the same), at most three looks a day. The app's own
 * agent panel is refused here, so since 2026-10-10 it has no model at all;
 * widening this set to it is a product decision, not a line here.
 *
 * One narrow exception, for the AI tab's Try it (decided by the owner,
 * 2026-10-16: "a chatbot sort of thing … that I'm able to test it"): a console
 * grant may start a turn when the gateway says it is a Try it turn **and** its
 * person can edit `@context-lc`, whose `ai/` notes are the setups being tried.
 * The flag comes from the gateway's own route, behind the gateway secret,
 * never from the app; the role is checked here, from the grant, so a console
 * grant of anybody else is refused exactly as before. It is metered on the
 * same feature, cap and kill switch, against the grant's own workspace.
 *
 * A second, for Tex in a note's comments (decided by the owner, 2026-11-20,
 * approving in-app Tex: "go ahead and orchestrate all of this"): a console
 * grant may start a turn when the gateway says it is a note run, the ask a
 * person typed in a note's comments in the app (`apps/mcp/src/http/noteRunDoor.js`),
 * which reads only, as that person. Like Try it, the flag comes from the
 * gateway's own route behind its secret, never from the app, and the turn is
 * metered on the same feature, cap and kill switch, against the grant's own
 * workspace. Any other console turn is refused exactly as before.
 *
 * A Lab note run (`tex_model` purpose `lab-note-run`) is no longer counted
 * here: the Lab left Context for Tex's Worker, so its flag is refused like any
 * other console turn.
 *
 * A third, for a bot that runs on Tex (SUPA-367, Seyi, 2026-12-24: one kind of bot, no new spending cap): a run's own
 * grant (`context_bot_runner_<bot>`) may start a turn, counted on the bot's
 * person's personal workspace, never the workspace the bot works in. They count under
 * their own name (`BOT_RUN_FEATURE`), so bots never use up their person's texts, and no count stops them (Dev2,
 * 2026-12-25): each bot's `daily_limit` in dollars does, asked by the gateway.
 *
 * A background job's turns are not counted against the cap (decided by the
 * owner, 2026-10-31, after three restarted jobs used up a day's 100 in five
 * minutes): its parts, the advisor's check on each (inside the part's own
 * turn) and its reports to the chat's turn. The gateway says which turns
 * those are, as it says Try it; only a chat's grant (texting or group) is
 * believed, and they are held to `BACKGROUND_TURNS_PER_DAY` instead.
 *
 * Nothing about the conversation reaches this file. The gateway reports token
 * counts after a turn, never text.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { type MutationCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { clampTokens, countTurn, recordTurn, resolveTurn } from "./lib/jev/turns";
import { usageRow, utcDay, writingCostMicroUsd } from "./lib/jev/meter";
import { recordGroupUsage, usageWho, type UsageWho } from "./lib/textGroupUsage";
import { GLM_MODEL } from "./lib/jev/models";
import { personalWorkspaceOf, TEXTS_CLIENT_ID } from "./textLinks";
import { BOT_RUNNER_CLIENT_PREFIX, isBotHelperClient } from "./lib/botRunGrants";
import { TEXTS_GROUP_CLIENT_ID } from "./textGroups";
import { ROUTINES_CLIENT_ID } from "./lib/routines/model";
import { DREAMS_CLIENT_ID } from "./lib/texJobClients";
import { HEARTBEAT_CLIENT_ID } from "./lib/texJobClients";
import { HOUSEKEEPING_CLIENT_ID } from "./lib/texJobClients";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { CONSOLE_CLIENT_ID } from "./agentGrant";
import { resolveGrantByAccessTokenHandler } from "./lib/controlPlane/session";
import { resolveLiveGrant } from "./lib/controlPlane/liveGrants";
import { resolveSeatRunGrant } from "./lib/controlPlane/seatRunGrants";

/** The clients that may spend the built-in model. Nothing else, whatever its plan. */
const BUILTIN_CLIENTS: ReadonlySet<string> = new Set([
  TEXTS_CLIENT_ID,
  ROUTINES_CLIENT_ID,
  DREAMS_CLIENT_ID,
  HEARTBEAT_CLIENT_ID,
  HOUSEKEEPING_CLIENT_ID,
]);

/** The meter's name for this feature. Permanent: usage and switches are keyed by it. */
export const BUILTIN_FEATURE = "assistant" as const;
/** A bot's runs on Tex: counted on the bot's person apart from their texts, and held by each bot's dollars, not by a count. */
export const BOT_RUN_FEATURE = "botRun" as const;

const refusalValidator = v.union(
  v.literal("disabled"),
  v.literal("switched_off"),
  v.literal("not_premium"),
  v.literal("daily_cap"),
  v.literal("not_texts"),
);

/**
 * The workspace a texting or routine grant's turn is charged to: the grant's own default,
 * which the gateway's `/agent` route also answers in. Null for an unknown or
 * dead token, a grant for any other client, or an expected workspace the grant
 * cannot reach. A group chat's turn also names the chat and the person it is recorded against.
 */
async function chargedWorkspace(
  ctx: MutationCtx,
  hashedAccessToken: string,
  expectedWorkspaceId: string | null,
  tryIt = false,
  noteRun = false,
): Promise<{ workspaceId: Id<"workspaces">; chat: boolean; seat?: boolean; feature?: typeof BOT_RUN_FEATURE; group?: { groupId: Id<"textGroups">; who: UsageWho } } | { refused: "not_texts" } | null> {
  const turn = await resolveTurn(ctx, hashedAccessToken, expectedWorkspaceId);
  if (turn === null) return null;
  if (BUILTIN_CLIENTS.has(turn.clientId)) {
    // A seat run (SUPA-254) acts in the shared workspace, but its model calls are the person's own Tex answering for
    // them, so they count on the person's personal workspace, where their texting grant lives, not on the shared
    // workspace's daily cap (Torvalds's review of #1796).
    const seat = await resolveSeatRunGrant(ctx, hashedAccessToken);
    if (seat !== null) return { workspaceId: seat.grant.workspaceId, chat: true, seat: true };
    return { workspaceId: turn.workspaceId, chat: turn.clientId === TEXTS_CLIENT_ID };
  }
  // A group chat's turn is charged to the chat's sponsor, who brought Tex in: their personal workspace's plan, cap and
  // meter (`mintGroupGrant`). Its cost is also recorded against the person who tagged Tex (`recordBuiltinUsage`).
  if (turn.clientId === TEXTS_GROUP_CLIENT_ID) {
    // Through the live-grant resolver, not the token index: a token a newer mint replaced is still this grant's
    // until it expires (`keepEarlierToken`), and the turn holding it is charged like any other.
    const grant = (await resolveLiveGrant(ctx, hashedAccessToken))?.grant ?? null;
    const charged = grant?.texGroup?.meterWorkspaceId;
    if (grant === null || grant.texGroup === undefined || charged === undefined) return null;
    return { workspaceId: charged, chat: true, group: { groupId: grant.texGroup.groupId, who: usageWho(grant) } };
  }
  // One run of a person's bot on Tex (SUPA-367): a meter for their bots, on their own personal workspace, whichever
  // workspace the bot works in, so a shared workspace never pays for one member's bot. Never on a
  // helper's grant.
  if (turn.clientId.startsWith(BOT_RUNNER_CLIENT_PREFIX)) {
    if (isBotHelperClient(turn.clientId)) return { refused: "not_texts" };
    const grant = (await resolveLiveGrant(ctx, hashedAccessToken))?.grant ?? null;
    if (grant === null) return { refused: "not_texts" };
    const charged = await personalWorkspaceOf(ctx, grant.userId);
    return charged === null ? null : { workspaceId: charged, chat: false, feature: BOT_RUN_FEATURE };
  }
  if (tryIt && turn.clientId === CONSOLE_CLIENT_ID && (await editsAiNotes(ctx, hashedAccessToken))) {
    return { workspaceId: turn.workspaceId, chat: false };
  }
  if (noteRun && turn.clientId === CONSOLE_CLIENT_ID) return { workspaceId: turn.workspaceId, chat: false };
  return { refused: "not_texts" };
}

/** Whether a grant's person is an owner or editor of `@context-lc`, whose `ai/` notes Try it runs. */
export async function editsAiNotes(ctx: MutationCtx, hashedAccessToken: string): Promise<boolean> {
  const pin = await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", PINNED_CONTEXT_SLUG)).unique();
  if (pin === null) return false;
  const pinned = (await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken, places: [pin._id] }))?.workspaces.find((entry) => entry.workspaceId === pin._id);
  return pinned !== undefined && (pinned.role === "owner" || pinned.role === "editor");
}

/**
 * How long a counted run's row is kept: past any token's life (a texting token lives 15 minutes) and past the day
 * the cap is counted in, so a run is never counted twice while its token can still ask.
 */
const COUNTED_RUN_MS = 24 * 60 * 60 * 1000;
/** Expired rows swept each time a run is counted: bounded, so one call never walks the table. */
const SWEEP_PER_COUNT = 10;

async function countedRun(ctx: MutationCtx, hashedAccessToken: string, now: number): Promise<boolean> {
  const row = await ctx.db
    .query("builtinCountedRuns")
    .withIndex("by_access_token", (q) => q.eq("hashedAccessToken", hashedAccessToken))
    .first();
  return row !== null && row.expiresAt > now;
}

async function markCounted(ctx: MutationCtx, hashedAccessToken: string, now: number): Promise<void> {
  const old = await ctx.db
    .query("builtinCountedRuns")
    .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
    .take(SWEEP_PER_COUNT);
  for (const row of old) await ctx.db.delete(row._id);
  await ctx.db.insert("builtinCountedRuns", { hashedAccessToken, expiresAt: now + COUNTED_RUN_MS });
}

/**
 * May this turn use the built-in model? Counts the turn as one call when it may,
 * so the cap is enforced before anything is spent rather than after.
 *
 * Each run is counted once, by its access token (Finance's option (a)). `round` is a model round's own ask
 * (`apps/mcp/src/tools/texModel.js` `roundAction`): a token its start already counted is answered allowed without
 * counting again, and a round on a token nothing counted yet is counted now, so a round with no start is still on the
 * cap. A job's check counts as a background turn, held to `BACKGROUND_TURNS_PER_DAY`, as its job's turns are.
 */
export const startBuiltinTurn = internalMutation({
  args: {
    hashedAccessToken: v.string(),
    expectedWorkspaceId: v.union(v.string(), v.null()),
    /** Set by the gateway's Try it route only; see the file's head. */
    tryIt: v.optional(v.boolean()),
    /** A background job's part or its report to the chat, said by the gateway; honoured for a chat's grant only. See the file's head. */
    background: v.optional(v.boolean()),
    /** Set by the gateway's note-run route only (an ask in a note's comments); see the file's head. */
    noteRun: v.optional(v.boolean()),
    /** A model round's ask: allowed without a second count when this token's run was already counted. */
    round: v.optional(v.boolean()),
    /** Was `tex_model` purpose `lab-note-run`. Accepted and ignored: the Lab left Context for Tex's Worker. */
    labRun: v.optional(v.boolean()),
  },
  returns: v.union(
    v.null(),
    v.object({ allowed: v.literal(true), remaining: v.number() }),
    v.object({ allowed: v.literal(false), reason: refusalValidator }),
  ),
  handler: async (ctx, args) => {
    const charged = await chargedWorkspace(ctx, args.hashedAccessToken, args.expectedWorkspaceId, args.tryIt === true, args.noteRun === true);
    if (charged === null) return null;
    if ("refused" in charged) return { allowed: false as const, reason: charged.refused };
    const now = Date.now();
    // Already counted with its start: allowed, and no second count (`remaining` is not read for a round).
    if (args.round === true && (await countedRun(ctx, args.hashedAccessToken, now))) return { allowed: true as const, remaining: 0 };
    // A seat run (SUPA-254) is held to its own daily limit per person, never the person's own cap (Torvalds's review of #1796).
    const verdict = await countTurn(ctx, charged.feature ?? BUILTIN_FEATURE, charged.workspaceId, now, { background: args.background === true && charged.chat, seat: charged.seat === true });
    if (verdict.allowed && !(await countedRun(ctx, args.hashedAccessToken, now))) await markCounted(ctx, args.hashedAccessToken, now);
    return verdict;
  },
});

/**
 * What a finished turn spent, priced from the model's own counts, at the rate
 * of the model that answered. Best effort from the gateway's side: the turn was
 * already counted against the cap.
 * `decisionTokens` is what the turn read through Clef, which picks the next
 * page to open (Tex's `gateway/agent/computer.js`); it is priced at Clef's rate
 * by `addUsage`, not the writing model's.
 */
export const recordBuiltinUsage = internalMutation({
  args: {
    hashedAccessToken: v.string(),
    expectedWorkspaceId: v.union(v.string(), v.null()),
    botReport: v.optional(v.string()),
    inputTokens: v.number(),
    outputTokens: v.number(),
    decisionTokens: v.optional(v.number()),
    /** Prompt tokens read from the provider's cache, priced at its cache-read rate. Absent from older callers. */
    cacheReadTokens: v.optional(v.number()),
    /** Prompt tokens written to the provider's cache, priced at its cache-write rate. Absent from older callers. */
    cacheWriteTokens: v.optional(v.number()),
    /** The model that answered, priced from the table in `lib/jev/meter.ts`. Unknown or malformed: GLM's rates. */
    model: v.optional(v.string()),
    failed: v.boolean(),
    ms: v.number(),
    tryIt: v.optional(v.boolean()),
    /** The turn was counted as a background job's (`startBuiltinTurn`): a failure moves nothing on the cap. */
    background: v.optional(v.boolean()),
    noteRun: v.optional(v.boolean()),
    labRun: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const charged = await chargedWorkspace(ctx, args.hashedAccessToken, args.expectedWorkspaceId, args.tryIt === true, args.noteRun === true);
    if (charged === null || "refused" in charged) return false;
    const now = Date.now();
    // Only a live bot grant can replay a report. The marker and usage commit in the same mutation.
    // This namespace cannot match a start's token hash. The 24h sweep outlives even a long bot grant.
    if (args.botReport !== undefined) {
      if (charged.feature !== BOT_RUN_FEATURE || !/^[0-9a-f]{64}$/.test(args.botReport)) return false;
      const receipt = `meter:${args.hashedAccessToken}:${args.botReport}`;
      if (await countedRun(ctx, receipt, now)) return true;
      await markCounted(ctx, receipt, now);
    }
    const costMicroUsd = await recordTurn(ctx, charged.feature ?? BUILTIN_FEATURE, charged.workspaceId, { ...args, background: (args.background === true && charged.chat) || charged.seat === true }, GLM_MODEL, now);
    if (charged.group !== undefined) await recordGroupUsage(ctx, charged.group.groupId, charged.group.who, costMicroUsd, now);
    return true;
  },
});

/** The most models one share is priced across: a turn runs on one or two (`modelPlan.js`). */
export const MAX_SHARE_PARTS = 8;
const DAY_MS = 86_400_000;

/**
 * `[used N%]` on Tex's own note mail (`packages/shared/src/texShared/mail.cjs`; Grok Bot, approved by Dev, 2026-11-29):
 * what the work cost as a whole percent of what this workspace's Tex spent over the last 7 UTC days, this work
 * included. 0 only when nothing was metered; never above 100.
 */
export function weekShare(spentMicroUsd: number, weekMicroUsd: number): number {
  if (!(spentMicroUsd > 0)) return 0;
  return Math.min(100, Math.round((100 * spentMicroUsd) / Math.max(weekMicroUsd, spentMicroUsd)));
}

/**
 * A run's spend so far as its share of the week (`weekShare`), for the run's own grant only. `parts` are its token
 * counts by model, priced here at list as the meter prices them; the week is the meter's own daily rows, which already
 * hold this run's metered rounds. Reads only. Null for a token that may not spend.
 */
export const spendShare = internalMutation({
  args: {
    hashedAccessToken: v.string(),
    expectedWorkspaceId: v.union(v.string(), v.null()),
    parts: v.array(v.object({ model: v.string(), input: v.number(), output: v.number(), cacheRead: v.number(), cacheWrite: v.number() })),
  },
  returns: v.union(v.null(), v.object({ used: v.number() })),
  handler: async (ctx, args) => {
    const charged = await chargedWorkspace(ctx, args.hashedAccessToken, args.expectedWorkspaceId);
    if (charged === null || "refused" in charged) return null;
    const spent = args.parts
      .slice(0, MAX_SHARE_PARTS)
      .reduce((sum, part) => sum + writingCostMicroUsd({ input: clampTokens(part.input), output: clampTokens(part.output), cacheRead: clampTokens(part.cacheRead), cacheWrite: clampTokens(part.cacheWrite), model: part.model }), 0);
    const now = Date.now();
    let week = 0;
    for (let day = 0; day < 7; day += 1) week += (await usageRow(ctx, utcDay(now - day * DAY_MS), charged.feature ?? BUILTIN_FEATURE, charged.workspaceId))?.costMicroUsd ?? 0;
    return { used: weekShare(spent, week) };
  },
});
