import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * One entry of a turn's trace, as the table keeps it. Anything that hands a
 * stored trace back (the staff console's reports) returns it in this shape, so
 * a field added here cannot fail their return check.
 */
export const agentTurnTraceEntry = v.object({
  kind: v.union(v.literal("model"), v.literal("tool"), v.literal("router"), v.literal("fallback")),
  tool: v.optional(v.string()),
  // tool: which of the tool's actions ran (`write`'s `save`), a name from its fixed list, never an argument's value.
  action: v.optional(v.string()),
  // tool: which of the six it was called as (`write`), when it ran as an older tool (`write_note`).
  six: v.optional(v.string()),
  // router: the tier picked and the model it runs on; fallback: the model
  // the turn went on with. Model names only, as the turn's own `model`.
  tier: v.optional(v.union(v.literal("main"), v.literal("think"))),
  // router: how sure it was the text needs thinking (0 to 1) when it
  // said so, kept whether or not that cleared the setup's cutoff.
  confidence: v.optional(v.number()),
  model: v.optional(v.string()),
  // model: the HTTP status a failed or retried round got; fallback: the
  // status that caused it. A number, never a provider's words.
  status: v.optional(v.number()),
  retried: v.optional(v.boolean()),
  // model: the round stopped at the output cap, out of room to think and answer.
  cut: v.optional(v.boolean()),
  // tool: the egress gate held the call for the person's yes; it ran later or not at all.
  held: v.optional(v.boolean()),
  // tool: a designed send-back (a page with no picture asking for its scene). A call that worked.
  ask: v.optional(v.boolean()),
  // tool: a plain note write that changed one of Tex's own state files with no dedicated action yet (rule 3 of the
  // tool rules, Tex's `src/toolRules.cjs`): its name from that closed list, never a path.
  state: v.optional(v.string()),
  ok: v.boolean(),
  ms: v.number(),
});

/**
 * The tool list a turn's model was shown (rules 1 and 2 of the tool rules, Tex's `src/toolRules.cjs`;
 * Tex's `gateway/agent/turnLog.js` `toolsShownOf`): the whole list's fingerprint and each tool's name, size and
 * fingerprint. Fingerprints and counts, never words.
 */
export const agentTurnToolsShown = v.object({
  list: v.string(),
  each: v.array(v.object({ name: v.string(), chars: v.number(), print: v.string() })),
});

/**
 * One row per agent turn: where its time went and which tools it called, so
 * the agent can be audited and made faster (asked for by the owner,
 * 2026-10-07: "see how much time and what tool calls are being made").
 *
 * METADATA ONLY, like every table here. Never the question, the answer, a
 * tool's arguments or its result: a tool's name, whether it worked and how
 * long it took is what makes a slow turn diagnosable, and an argument is a
 * path or a query, which is a fact about what somebody looks for in their
 * own notes. Kept `AGENT_TURN_RETENTION_MS` (`functions/agentTurns.ts`).
 */
export const agentTurnTables = {
  agentTurns: defineTable({
    workspaceId: v.id("workspaces"),
    grantId: v.id("oauthGrants"),
    /** Which client asked: the texting assistant or the app's own agent. */
    client: v.union(v.literal("texts"), v.literal("app")),
    provider: v.string(),
    model: v.string(),
    outcome: v.union(v.literal("answered"), v.literal("exhausted"), v.literal("failed")),
    at: v.number(),
    /** Whole request, model calls and tool calls, in milliseconds. */
    ms: v.number(),
    /**
     * How long the text waited before the gateway had it: the group pause,
     * the decision, the queue, a retry (Tex's `gateway/agent/turnLog.js`
     * `waitBefore`). `ms` starts after it. Missing on turns the Worker did not
     * time, and on every turn before 2026-10-30.
     */
    waitMs: v.optional(v.number()),
    modelMs: v.number(),
    toolMs: v.number(),
    rounds: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    /**
     * Where the turn came from (`TURN_KINDS`, `functions/agentTurns.ts`): a
     * person's own texts, a group chat, a background job, a routine, or the
     * app. Missing on turns from before 2026-10-24.
     */
    kind: v.optional(v.union(v.literal("one"), v.literal("group"), v.literal("job"), v.literal("routine"), v.literal("app"))),
    /** Prompt tokens read from and written to the provider's cache, beside `inputTokens`. */
    cacheReadTokens: v.optional(v.number()),
    cacheWriteTokens: v.optional(v.number()),
    /**
     * What the turn cost at list price, in millionths of a US dollar, priced
     * per model from `MODEL_USD_PER_MTOK` (`lib/jev/meter.ts`) when the
     * gateway sent each model's own counts.
     */
    costMicroUsd: v.optional(v.number()),
    /** Each model the turn ran on and what it spent there: a planned turn runs on two. */
    models: v.optional(
      v.array(
        v.object({
          model: v.string(),
          inputTokens: v.number(),
          outputTokens: v.number(),
          cacheReadTokens: v.number(),
          cacheWriteTokens: v.number(),
          costMicroUsd: v.number(),
        }),
      ),
    ),
    /** In order: each model round, and each tool call between them. */
    trace: v.array(agentTurnTraceEntry),
    /** The tool list its model was shown. Missing on turns from before 2026-11-20. */
    tools: v.optional(agentTurnToolsShown),
  })
    .index("by_at", ["at"])
    .index("by_workspace_at", ["workspaceId", "at"])
    // A finished conversation's turns, for its review's cost (`texReviews.conversationSpend`).
    .index("by_grant_at", ["grantId", "at"]),

  /**
   * One small row per turn, beside its `agentTurns` row: the figures the staff
   * console counts over a whole month (outcome, durations, how many tool
   * calls), without the trace. A month of whole turns passes a query's read
   * limit, so the counts and the timings read these and only the newest turns
   * are read whole. Written with the turn, purged with it, and built for older
   * turns by `agentTurnMarks.backfill`. Metadata only, as the turn is.
   */
  agentTurnMarks: defineTable({
    turn: v.id("agentTurns"),
    workspaceId: v.id("workspaces"),
    client: v.union(v.literal("texts"), v.literal("app")),
    kind: v.optional(v.union(v.literal("one"), v.literal("group"), v.literal("job"), v.literal("routine"), v.literal("app"))),
    provider: v.string(),
    model: v.string(),
    outcome: v.union(v.literal("answered"), v.literal("exhausted"), v.literal("failed")),
    at: v.number(),
    ms: v.number(),
    modelMs: v.number(),
    toolMs: v.number(),
    toolCalls: v.number(),
    /** The turn's list-price cost in millionths of a dollar, as on the turn. */
    costMicroUsd: v.optional(v.number()),
    /** The account whose own text in a group chat this turn answered (`lib/groupTexter.ts`), from 2026-12-31 on. */
    texter: v.optional(v.id("users")),
  })
    .index("by_at", ["at"])
    .index("by_workspace_at", ["workspaceId", "at"])
    .index("by_turn", ["turn"]),
};
