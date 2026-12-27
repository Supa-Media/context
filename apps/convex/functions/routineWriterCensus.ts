/**
 * How many group chat routines have nobody to run as (`writer_unknown`; SUPA-464, `projects/tex-group-reminders-lost`).
 *
 * The scheduler used to forget who saved a group's reminder, and such a row never runs. The fix went live at
 * 2026-12-25T21:07:59Z (context#2104), and the brief's measure is that no group reminder saved in the 24 hours after
 * it is left like that. A group routine is a row in a workspace that is not personal: a shared workspace's `chat:`
 * routine, or a chat's home routine in the pin.
 *
 *  - `groupRoutines`: group routine rows today; `unknown`: those waiting as `writer_unknown`;
 *  - `createdInWindow` and `unknownCreatedInWindow`: the same, for rows first made at or after `since` and before
 *    `since` plus 24 hours.
 *
 * It reads rows as they are now: one deleted since, or one saved again by somebody who can write (which clears the
 * code), is not counted. `capped` says there were more rows than one run reads, so the numbers are a floor.
 *
 * Read only. Counts only, never an id, a path, a name or a key: it is run from the `Routine writer census`
 * workflow, whose log is public.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { WRITER_UNKNOWN } from "./lib/routines/model";

/** When context#2104 reached production. */
const FIX_LIVE_AT = Date.parse("2026-12-25T21:07:59Z");
const WINDOW_MS = 24 * 60 * 60 * 1000;
/** At most this many routine rows are read in one run. */
const MAX_ROWS = 6_000;

export const run = internalQuery({
  args: { since: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const since = args.since ?? FIX_LIVE_AT;
    const rows = await ctx.db.query("routines").withIndex("by_workspace_path").take(MAX_ROWS + 1);
    const kinds = new Map<Id<"workspaces">, Doc<"workspaces">["kind"] | null>();
    const counts = { groupRoutines: 0, unknown: 0, createdInWindow: 0, unknownCreatedInWindow: 0 };
    for (const row of rows.slice(0, MAX_ROWS)) {
      let kind = kinds.get(row.workspaceId);
      if (kind === undefined) {
        kind = (await ctx.db.get(row.workspaceId))?.kind ?? null;
        kinds.set(row.workspaceId, kind);
      }
      if (kind === null || kind === "personal") continue;
      const unknown = row.lastOutcome === WRITER_UNKNOWN;
      const inWindow = row._creationTime >= since && row._creationTime < since + WINDOW_MS;
      counts.groupRoutines += 1;
      if (unknown) counts.unknown += 1;
      if (inWindow) counts.createdInWindow += 1;
      if (unknown && inWindow) counts.unknownCreatedInWindow += 1;
    }
    return {
      since: new Date(since).toISOString(),
      windowOver: Date.now() >= since + WINDOW_MS,
      capped: rows.length > MAX_ROWS,
      ...counts,
    };
  },
});
