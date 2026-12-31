/**
 * Send every person's `reach` to their object again (2026-11-02): each reach row now carries `rowNames`, the names a
 * grant on a row gives (`lib/accessObjects/expected.ts` `rowNamesOf`). A person whose access is decided in their
 * object is never copied into by the backfill (`accessObjects.ts` skips `object`), and reach is sent only when one of
 * its sources changes, so rows copied before the change hold no names until this runs. It queues the same outbox entry
 * a change would (`lib/accessHandOff/flush.ts`), so the push reads reach as Convex holds it then and writes it whole.
 * One on its owner's Mac tells its object so too, since the reach rows that object writes carry it (2026-12-31).
 * With `members`, only the members in a group are sent again (2026-12-31): each member row now carries `groupIds`, and
 * where members are decided in the object a row is sent only when the person joins something. Until then a row without
 * them opens nothing shared with a group (`apps/mcp/src/workspaceStore/rowNames.js` `held`).
 * Each workspace is sent who the groups and addresses on its rows are too (`lib/accessObjects/grantFacts.ts`).
 *
 * Run from the `Access reach resend` workflow, whose log is public: it answers counts and a cursor only. `dryRun`
 * counts and queues nothing.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "./lib/rowWatch/mutations";
import { refreshCopies } from "./lib/accessHandOff/refreshCopies";
import { accessHomeOf } from "./lib/accessObjects/home";

/** Workspaces read per page. */
const PAGE = 100;
/** The most group rows of one workspace read at once. */
const GROUP_ROWS = 1000;

export const resend = internalMutation({
  args: { dryRun: v.boolean(), cursor: v.optional(v.string()), members: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun, cursor, members }) => {
    const page = await ctx.db.query("workspaces").paginate({ cursor: cursor ?? null, numItems: PAGE });
    let people = 0;
    let queued = 0;
    let facts = 0;
    for (const workspace of page.page) {
      if (members === true) {
        if ((await accessHomeOf(ctx.db, workspace._id, "workspace")) === "convex") continue;
        const inGroups = await ctx.db.query("workspaceGroupMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id)).take(GROUP_ROWS + 1);
        if (inGroups.length > GROUP_ROWS) throw new Error("access resend: too many group rows");
        const userIds = [...new Set(inGroups.map((row) => String(row.userId)))].sort();
        people += userIds.length;
        if (userIds.length === 0) continue;
        queued += 1;
        if (dryRun) continue;
        await ctx.db.insert("accessObjectOutbox", { workspaceId: workspace._id, tables: [], adds: { userIds, inviteIds: [] }, at: Date.now() });
        await ctx.scheduler.runAfter(0, internal.functions.accessObjectPush.drain, { workspaceId: workspace._id });
        continue;
      }
      const tables: ("reach" | "grantFacts")[] = [];
      if (workspace.kind === "personal") {
        people += 1;
        if ((await accessHomeOf(ctx.db, workspace._id, "person")) !== "convex") {
          queued += 1;
          tables.push("reach");
        }
      }
      if ((await accessHomeOf(ctx.db, workspace._id, "workspace")) !== "convex") {
        facts += 1;
        tables.push("grantFacts");
      }
      if (!dryRun && workspace.localServerHash) await refreshCopies(ctx, workspace._id, Date.now());
      if (dryRun || tables.length === 0) continue;
      await ctx.db.insert("accessObjectOutbox", { workspaceId: workspace._id, tables, at: Date.now() });
      await ctx.scheduler.runAfter(0, internal.functions.accessObjectPush.drain, { workspaceId: workspace._id });
    }
    return { dryRun, people, queued, facts, done: page.isDone, cursor: page.continueCursor };
  },
});
