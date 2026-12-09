import { defineTable } from "convex/server";
import { v } from "convex/values";

/** A failed call to one of Context's own MCP tools, as kept: see `mcpToolFailures` below. */
const failureRow = {
  /** The hour it happened, UTC, in milliseconds. */
  at: v.number(),
  /** `YYYY-MM-DD`, UTC. */
  day: v.string(),
  /** Where the caller ran it: `one`, `group`, `job`, `routine`, `app` or `check_in`. */
  kind: v.string(),
  tool: v.string(),
  /** One of `TOOL_FAILURE_CAUSES`. */
  cause: v.string(),
  why: v.string(),
  /** The model that made the call, when the caller said. */
  model: v.optional(v.string()),
  /**
   * Sent under staging Tex's staff test persona (`TEX_STAGING_PERSONA`, `lib/stagingPersona.ts`), marked when it is
   * recorded, so the failure numbers can show staging apart (Tex Worker, 2026-12-09). Names nobody: the persona is
   * the company's test account, and a real person's row carries no mark. Missing on rows before 2026-12-09.
   */
  staging: v.optional(v.literal(true)),
};

export const mcpToolFailureTables = {
  /**
   * One row per failed call to one of Context's own MCP tools, so the team can
   * see why tools fail and whether a fix held (Dev2, 2026-11-10: "whenever
   * there is a tool call failure, I want it logged and visible for us to
   * understand why"). Context's data: the tools are Context's, whoever called
   * them (`functions/mcpToolFailures.ts`).
   *
   * NAMES NOBODY. No workspace, grant, chat or person (only `staging`, the test persona's mark), and `at` is kept to the
   * hour, so a row cannot be laid beside a turn row to find whose it was.
   * `why` is the reason with every value taken out by the caller and again
   * here (`keptWhy`): the sentence our code wrote, never the path, quote or
   * search it was about. Kept `TOOL_FAILURE_RETENTION_MS`.
   */
  mcpToolFailures: defineTable(failureRow)
    .index("by_at", ["at"])
    .index("by_tool_at", ["tool", "at"]),

};
