/**
 * Which workspaces `files.privacy-from-object` judged by the object's rules while it was on for staff (SUPA-93 step 1,
 * 2026-12-23 18:43Z to 20:44Z, `staff: true` in code from #1345 until #1373). The gateway's `none_kept` binding opens
 * in that window are the only ones the flag could change (`apps/mcp/src/sessionStore.js`); this says, for each of their
 * workspaces, whether the flag was on for it then: on its object, at most `PRIVACY_FROM_OBJECT_MAX_MEMBERS` members,
 * and every member staff (`userIsStaff`), which is `flagOnForEveryMember` with the staff default and no console row.
 * Read-only. The workflow that calls it prints counts only (`scripts/privacy-staff-window.mjs`).
 */

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalQuery } from "./_generated/server";
import { userIsStaff } from "./lib/admin";
import { objectHomeNow } from "./lib/nodes/listing";
import { PRIVACY_FROM_OBJECT_FLAG, PRIVACY_FROM_OBJECT_MAX_MEMBERS } from "./nodesPrivacy";

const word = v.union(v.literal("unknown"), v.literal("not_object"), v.literal("members_out_of_range"), v.literal("not_all_staff"), v.literal("staff_judged"));

export const judged = internalQuery({
  args: { workspaceIds: v.array(v.string()) },
  returns: v.object({ flagRow: v.union(v.string(), v.null()), words: v.array(word) }),
  handler: async (ctx, { workspaceIds }) => {
    if (workspaceIds.length > 500) throw new Error("at most 500 workspaces");
    const row = await ctx.db
      .query("featureFlags")
      .withIndex("by_flag", (q) => q.eq("flagId", PRIVACY_FROM_OBJECT_FLAG))
      .first();
    const words = [];
    for (const raw of workspaceIds) {
      const workspaceId = ctx.db.normalizeId("workspaces", raw) as Id<"workspaces"> | null;
      if (workspaceId === null || (await ctx.db.get(workspaceId)) === null) {
        words.push("unknown" as const);
        continue;
      }
      if (!(await objectHomeNow(ctx.db, workspaceId))) {
        words.push("not_object" as const);
        continue;
      }
      const members = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(PRIVACY_FROM_OBJECT_MAX_MEMBERS + 1);
      if (members.length === 0 || members.length > PRIVACY_FROM_OBJECT_MAX_MEMBERS) {
        words.push("members_out_of_range" as const);
        continue;
      }
      let staff = true;
      for (const member of members) if (!(await userIsStaff(ctx, member.userId))) staff = false;
      words.push(staff ? ("staff_judged" as const) : ("not_all_staff" as const));
    }
    return { flagRow: row?.mode ?? null, words };
  },
});
