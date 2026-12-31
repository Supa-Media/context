import type { MutationCtx } from "../_generated/server";
/**
 * WHY CONTEXT'S TOOL CALLS FAIL: one anonymous row per failed call to one of
 * Context's own MCP tools, for the admin console's "Why tools fail" and the
 * Lab's tool stats (Dev2, 2026-11-10; `docs/decisions/observability/tool-failures.md`).
 *
 * The caller (today the texting assistant's Worker) sends each failure as a
 * tool name, a cause code and the reason with every value taken out, through
 * `/gateway/tool-failures`. A grant proves a live connection asked; the row
 * keeps nothing of it. The shape is pinned here: a name must look like a
 * tool's, a cause must be one of ours, and the reason loses anything that
 * still looks like a value (a link, an address, a handle, a number) and is cut
 * to one short line.
 *
 * The rows were kept as `texToolFailures` until 2026-11-30, then moved here
 * and the old table dropped.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { resolveGrantByAccessTokenHandler } from "./lib/controlPlane/session";
import { dayKey } from "./lib/usage";
import { stagingPersonaOf } from "./lib/stagingPersona";

/** Long enough to see a fix hold over weeks; the dashboard's widest window is 90 days. */
export const TOOL_FAILURE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_FAILURES_PER_REPORT = 20;
export const MAX_WHY = 160;

export const TOOL_FAILURE_CAUSES = ["refused", "threw", "timed_out", "out_of_time", "not_offered", "no_such_action", "unknown_argument", "bad_arguments", "older_name", "repeated", "not_this_turn"] as const;
export const TOOL_FAILURE_KINDS = ["one", "group", "job", "routine", "app", "check_in"] as const;

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const MODEL = /^[\w@./:-]{1,128}$/;
const HOUR_MS = 60 * 60 * 1000;

export const toolFailureValidator = v.object({
  tool: v.string(),
  cause: v.string(),
  why: v.string(),
  model: v.optional(v.string()),
});

/**
 * The reason as it is kept: one line, no values left in it, at most `MAX_WHY` characters.
 *
 * A note's path is one of those values, and the one this product is about. The sentences come from the caller
 * (`agent/toolFailures.js`, in Tex's repository), which takes its own values out — but "no values left in it" is this
 * function's promise, and the report it feeds (`tex_dev tool_stats`) hands these sentences to a developer grant, so a
 * path a caller left in must not survive here. Before the digit rule, so a folder that starts with a number
 * (`2-areas/...`) is still one path rather than `<n>-areas/...`.
 */
export function keptWhy(why: string): string {
  const line = why
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/https?:\/\/\S+/gi, "<url>")
    .replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, "<email>")
    .replace(/[\w.-]+(?:\/[\w.-]+)+\.(?:md|csv|json|txt|pdf|png|jpe?g|webp|svg|html?)\b/gi, "<path>")
    .replace(/(^|[\s(\[])@[\w.-]+/g, "$1<@>")
    .replace(/\d+/g, "<n>")
    .replace(/(<n>[\s().:,/-]*)+<n>/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
  return (line.length > MAX_WHY ? `${line.slice(0, MAX_WHY - 1)}…` : line) || "(no reason given)";
}

export const recordToolFailures = internalMutation({
  args: {
    hashedAccessToken: v.string(),
    expectedWorkspaceId: v.union(v.string(), v.null()),
    kind: v.string(),
    failures: v.array(toolFailureValidator),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const session = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken: args.hashedAccessToken });
    if (session === null) return 0;
    if (args.expectedWorkspaceId !== null && args.expectedWorkspaceId !== session.workspaceId) return 0;
    if (!(TOOL_FAILURE_KINDS as readonly string[]).includes(args.kind)) return 0;
    const at = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
    // Staging Tex runs on this Context as one test persona; its failures are marked so the numbers show them apart.
    // By the person the grant is, not its workspace: a group chat's grant answers in the chat's home, not the persona's.
    const staging = stagingPersonaOf(process.env)?.userId === session.actorUserId;
    let kept = 0;
    for (const failure of args.failures.slice(0, MAX_FAILURES_PER_REPORT)) {
      if (!TOOL_NAME.test(failure.tool) || !(TOOL_FAILURE_CAUSES as readonly string[]).includes(failure.cause)) continue;
      await ctx.db.insert("mcpToolFailures", {
        at,
        day: dayKey(at),
        kind: args.kind,
        tool: failure.tool,
        cause: failure.cause,
        why: keptWhy(failure.why),
        ...(failure.model !== undefined && MODEL.test(failure.model) ? { model: failure.model } : {}),
        ...(staging ? { staging: true as const } : {}),
      });
      kept += 1;
    }
    return kept;
  },
});

/** Drop failures past their retention, a batch at a time (crons.ts). */
export const purgeOldToolFailures = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => await pruneFailures(ctx, Date.now()),
});

export async function pruneFailures(ctx: MutationCtx, now: number) {
  const before = now - TOOL_FAILURE_RETENTION_MS;
  const old = await ctx.db
    .query("mcpToolFailures")
    .withIndex("by_at", (q) => q.lt("at", before))
    .take(500);
  for (const row of old) await ctx.db.delete(row._id);
  return null;
}
