import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Jev smarts: the switches and the meter. See `lib/jev/README.md`.
 *
 * Neither table holds a question, an answer or a path. Usage is counts per
 * day, per feature, per workspace; a switch is a feature name and a boolean.
 */
export const jevTables = {
  /** One row per (day, feature, workspace). Numbers only. */
  jevUsage: defineTable({
    /** UTC day, `YYYY-MM-DD`. */
    day: v.string(),
    feature: v.string(),
    workspaceId: v.id("workspaces"),
    /** Requests that reached Jev and came back answered. */
    calls: v.number(),
    /** Requests that reached the Worker and failed there. */
    failed: v.number(),
    /** Requests the framework refused: switched off, or over the daily cap. */
    refused: v.number(),
    questions: v.number(),
    /** Estimated input tokens (Jev bills input only). */
    tokens: v.number(),
    /** Estimated cost in millionths of a US dollar, at `JEV_USD_PER_MTOK`. */
    costMicroUsd: v.number(),
    /** Time spent waiting on Jev, summed. */
    ms: v.number(),
    /**
     * Turns a background job ran for the person (its parts and its reports to
     * the chat): metered, never counted against the daily cap, only against
     * `BACKGROUND_TURNS_PER_DAY` (`lib/jev/meter.ts`). Absent on older rows.
     */
    background: v.optional(v.number()),
    /**
     * Seat runs (SUPA-254): Tex answering asks to an executive assistant seat it holds for the person. Counted here,
     * never in `calls`, so they have their own daily limit (`SEAT_RUNS_PER_DAY`) and never use up the person's own.
     */
    seat: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_day_feature_workspace", ["day", "feature", "workspaceId"])
    .index("by_feature_day", ["feature", "day"])
    // Ranged per workspace for the staff roster's AI column (`lib/jev/spend.ts`).
    .index("by_workspace_day", ["workspaceId", "day"]),

  /**
   * The same spend split by model, for the AI costs tab: one row per (day,
   * feature, model, workspace). Written next to `jevUsage` by `addModelUsage`
   * (`lib/jev/meter.ts`) whenever the model is known, so the two agree from the
   * day this table started; spend before that is in `jevUsage` only, and the
   * tab says so rather than guessing which model it was. Numbers only.
   */
  aiModelUsage: defineTable({
    day: v.string(),
    feature: v.string(),
    /** The model id as priced in `MODEL_USD_PER_MTOK` (ids in `lib/jev/models.ts`). */
    model: v.string(),
    workspaceId: v.id("workspaces"),
    /** Requests to this model that came back answered. */
    calls: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cacheReadTokens: v.number(),
    cacheWriteTokens: v.number(),
    /** Millionths of a US dollar, at list price. */
    costMicroUsd: v.number(),
    updatedAt: v.number(),
  })
    .index("by_day_feature_model_workspace", ["day", "feature", "model", "workspaceId"])
    .index("by_day", ["day"])
    .index("by_workspace_day", ["workspaceId", "day"]),

  /**
   * The runs already counted on the built-in model's cap, one row per access token (`builtinModel.ts`
   * `startBuiltinTurn`): a run's model rounds are counted with its start, once, and a round on a token with no row is
   * counted then. A token hash and when the row may go, nothing else; swept as rows are added.
   */
  builtinCountedRuns: defineTable({
    hashedAccessToken: v.string(),
    expiresAt: v.number(),
  })
    .index("by_access_token", ["hashedAccessToken"])
    .index("by_expiresAt", ["expiresAt"]),

  /**
   * Kill switches. `feature: "*"` is every feature at once. A missing row is
   * the feature's registry default (`lib/jev/features.ts`).
   */
  jevSwitches: defineTable({
    feature: v.string(),
    off: v.boolean(),
    reason: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_feature", ["feature"]),
};
