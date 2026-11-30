/**
 * Tex's old-line switch and per-chat moves, retired rather than moved (the Tex/Context split; Architect, 2026-11-30:
 * nothing in Tex read them any more). C4 order: Tex's `/lab-import/retire` copies every row through
 * `/agent-texts/lab-export` (`lib/gatewayRoutes/retiredLines.ts`, phone numbers hashed there) into a 30-day copy in its
 * own object; the counts are compared (`retiredLineCounts`); then `.github/workflows/convex-retired-lines.yml` clears
 * them (`clearRetiredLineRows`), and the tables are dropped.
 *
 * Temporary: deleted with the tables.
 */

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./lib/rowWatch/mutations";

export const RETIRED_LINE_TABLES = ["texOldLine", "texChatMoves"] as const;
export type RetiredLineTable = (typeof RETIRED_LINE_TABLES)[number];
export const RETIRED_LINE_PAGE = 200;
/** Rows one clearing call deletes: small steps, so no call nears a transaction's limits. */
const CLEAR_STEP = 200;

const tableValidator = v.union(...RETIRED_LINE_TABLES.map((name) => v.literal(name)));

/** One page of one retired table's rows, each whole (the route hashes the phone numbers before they leave). */
export const page = internalQuery({
  args: { table: tableValidator, paginationOpts: paginationOptsValidator },
  returns: v.object({ page: v.array(v.any()), continueCursor: v.string(), isDone: v.boolean() }),
  handler: async (ctx, { table, paginationOpts }) => {
    const result = await ctx.db.query(table).paginate(paginationOpts);
    return { page: result.page, continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

/** How many rows each retired table still holds, for comparing with Tex's copy before clearing. */
export const retiredLineCounts = internalQuery({
  args: {},
  returns: v.object({ texOldLine: v.number(), texChatMoves: v.number() }),
  handler: async (ctx) => ({
    texOldLine: (await ctx.db.query("texOldLine").collect()).length,
    texChatMoves: (await ctx.db.query("texChatMoves").collect()).length,
  }),
});

/** One small step of clearing a retired table, run until `more` is false; only after the counts matched. */
export const clearRetiredLineRows = internalMutation({
  args: { table: tableValidator },
  returns: v.object({ deleted: v.number(), more: v.boolean() }),
  handler: async (ctx, { table }) => {
    const rows = await ctx.db.query(table).take(CLEAR_STEP + 1);
    for (const row of rows.slice(0, CLEAR_STEP)) await ctx.db.delete(row._id);
    return { deleted: Math.min(rows.length, CLEAR_STEP), more: rows.length > CLEAR_STEP };
  },
});
