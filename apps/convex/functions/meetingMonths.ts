import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, internalQuery, type QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { copyRowOf } from "./lib/noteIds/state";
import { treeServesNow } from "./lib/nodes/listing";
import { liveRowsDoing, folderJobsOf } from "./lib/nodes/folderJobs";
import { liveNodeAt, rowsAfter } from "./lib/nodes/paths";
import { applyRowMove, insertFolder } from "./lib/nodes/rowMove";
import { queueFileLinks } from "./lib/nodes/folderLinks";
import { livePending } from "./lib/nodes/pendingAccess";
import { accessRowsOf, accessStateOf } from "./lib/nodes/accessRows";
import { refreshSnapshot } from "./lib/nodes/accessBackfill";
import { privacyEtagOf } from "./lib/nodes/readerRules";
import { meetingPlan } from "../../../packages/meetings/src/months.js";

const ws = { workspaceId: v.id("workspaces") };
const result = v.object({ ok: v.boolean(), changed: v.boolean(), files: v.number(), more: v.boolean() });
type Result = { ok: boolean; changed: boolean; files: number; more: boolean };
const review = { ok: false, changed: false, files: 0, more: false };

async function target(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const w = await ctx.db.get(workspaceId);
  if (w?.kind !== "personal" || (w.meetingsFolder !== undefined && w.meetingsFolder !== "meetings")) return null;
  const row = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).unique();
  return { home: row?.home ?? "bucket", configured: w.meetingsFolder === "meetings" };
}

export const inspect = internalQuery({
  args: ws, returns: v.union(v.null(), v.object({ home: v.string(), configured: v.boolean() })),
  handler: (ctx, { workspaceId }) => target(ctx, workspaceId),
});

// Only publish an object destination after its private root has committed.
// A concurrent preference change wins. A retry recovers a lost acknowledgement.
export const publish = internalMutation({
  args: ws, returns: v.boolean(),
  handler: async (ctx, { workspaceId }) => {
    const current = await target(ctx, workspaceId);
    if (current?.home !== "object") return false;
    if (!current.configured) await ctx.db.patch(workspaceId, { meetingsFolder: "meetings" });
    return true;
  },
});

export const bucket = internalMutation({
  args: { ...ws, dryRun: v.boolean() }, returns: result,
  handler: async (ctx, { workspaceId: id, dryRun }) => {
    const current = await target(ctx, id);
    if (current?.home !== "bucket" || !await treeServesNow(ctx.db, id) || !(await copyRowOf(ctx.db, id))?.keyedDoneAt) return review;
    if (livePending((await accessStateOf(ctx, id))?.pending, Date.now()).some(p => p.base === "team")) return review;
    const jobs = await folderJobsOf(ctx.db, id);
    const legacy = (jobs.jobs.inbox ?? "inbox") + "/meetings";
    const roots = await ctx.db.query("nodes").withIndex("by_parent_name", q => q.eq("workspaceId", id).eq("parentId", undefined)).take(2001);
    const old = await liveNodeAt(ctx.db, id, legacy);
    const rows = roots.filter(r => r.goneAt === undefined).map(r => ({ ...r, path: r.name }));
    if (old) rows.push(old);
    const roles = await liveRowsDoing(ctx.db, id, "meetings", 2);
    if (roots.length > 2000 || roles.some(r => r.path !== legacy && r.path !== "meetings")) return review;
    for (const path of [legacy, "meetings"]) {
      const below = await rowsAfter(ctx.db, id, path, undefined, 501);
      if (below.length > 500) return review;
      rows.push(...below.filter(r => r.goneAt === undefined && r.path !== path));
    }
    const plan = meetingPlan(legacy, current.configured, rows, await accessRowsOf(ctx, id));
    if (!plan) return review;
    const root = old ?? await liveNodeAt(ctx.db, id, "meetings");
    const batch = plan.moves.slice(0, 3);
    const changed = !current.configured || !!old || root?.access?.base !== "private" || batch.length > 0;
    const answer = { ok: true, changed, files: dryRun ? plan.moves.length : batch.length, more: !dryRun && plan.moves.length > batch.length };
    if (dryRun || !changed) return answer;
    await ctx.db.patch(id, { meetingsFolder: "meetings" });
    const now = Date.now();
    const folder = root?._id ?? await insertFolder(ctx, id, "meetings", undefined, now);
    await ctx.db.patch(folder, { access: { base: "private" }, role: "meetings" });
    await refreshSnapshot(ctx, id);
    const links = new Map<string, string>();
    for (const { from, to } of [...(old ? [{ from: legacy, to: "meetings" }] : []), ...batch]) {
      const moved = await applyRowMove(ctx, { workspaceId: id, from, to, now, privacyEtag: await privacyEtagOf(ctx, id) });
      if (!moved.ok) throw new Error("Meeting move refused");
      for (const pair of moved.files) {
        const original = links.get(pair.from) ?? pair.from;
        links.delete(pair.from);
        links.set(pair.to, original);
      }
    }
    await queueFileLinks(ctx, id, Array.from(links, ([to, from]) => ({ from, to })), now, true);
    return answer;
  },
});

export const run = internalAction({
  args: { dryRun: v.boolean(), cursor: v.optional(v.string()) },
  returns: v.object({ changed: v.number(), files: v.number(), failed: v.number(), skipped: v.number(), review: v.number(), done: v.boolean(), cursor: v.string() }),
  handler: async (ctx, { dryRun, cursor }) => {
    const page: { workspaceIds: Id<"workspaces">[]; done: boolean; cursor: string } =
      await ctx.runQuery(internal.functions.folderNumbers.workspacePage, { cursor, limit: 10 });
    const totals = { changed: 0, files: 0, failed: 0, skipped: 0, review: 0 };
    const migration = internal.functions.meetingMonths;
    for (const workspaceId of page.workspaceIds) {
      try {
        const current = await ctx.runQuery(migration.inspect, { workspaceId });
        if (!current) { totals.skipped++; continue; }
        if (current.home === "dual") { totals.review++; continue; }
        const object = current.home === "object" ? consoleWorkspaceClient(ctx, workspaceId) : null;
        let configured = current.configured;
        for (let i = 0; i < 10; i++) {
          const answer: Result = current.home === "bucket"
            ? await ctx.runMutation(migration.bucket, { workspaceId, dryRun })
            : await object!.write.meetingMonths({ dryRun, configured });
          if (answer.ok !== true) { totals.review++; break; }
          if (object && !dryRun && !configured) {
            if (!await ctx.runMutation(migration.publish, { workspaceId })) { totals.review++; break; }
            configured = true;
          }
          if (answer.changed && i === 0) totals.changed++;
          totals.files += answer.files;
          if (!answer.more) break;
          if (i === 9) totals.review++;
        }
      } catch { totals.failed++; }
    }
    return { ...totals, done: page.done, cursor: page.cursor };
  },
});
