import { getAuthUserId } from "./lib/signedIn";
import { v } from "convex/values";
import { query } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { workspaceBySlug } from "./lib/textGroupInvited";
import { getMembership } from "./lib/workspaceAuth";

/**
 * Where a `/note/@slug/<path>` link opens for the signed-in caller (`apps/mobile/app/note/[...address].tsx`).
 *
 * The console address only opens notes in a workspace the caller is a member of; anyone else landed on their own
 * home with no word about the note (the owner, 2026-10-27: a guest with an account tapped a note link from a Tex
 * WhatsApp guest chat and saw his own workspace).
 *
 *  - `member`: the console address, as before, which also handles a note that isn't there.
 *  - `none`: one answer for not granted, not there and no such workspace, so a link can't be used to ask whether
 *    a note exists in a workspace the caller can't see. This is a query, which cannot ask the workspace's object who a
 *    note names, so somebody a note was shared with is told `none` too and opens it from `@shared`.
 */
export const target = query({
  args: { slug: v.string(), path: v.string() },
  returns: v.union(
    v.object({ kind: v.literal("member") }),
    v.object({ kind: v.literal("none") }),
    v.object({ kind: v.literal("signed_out") }),
  ),
  handler: async (ctx, args) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return { kind: "signed_out" as const };
    const workspace = await workspaceBySlug(ctx, args.slug.trim().replace(/^@/, "").toLowerCase());
    if (workspace === null) return { kind: "none" as const };
    if ((await getMembership(ctx, workspace._id, userId)) !== null) return { kind: "member" as const };
    return { kind: "none" as const };
  },
});
