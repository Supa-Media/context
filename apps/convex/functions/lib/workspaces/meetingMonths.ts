import { v } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { type ActionCtx, type MutationCtx, type QueryCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import type { FolderNumbersPlan } from "../nodes/folderNumbers";
import { copyRowOf } from "../noteIds/state";
import { treeServesNow } from "../nodes/listing";
import { liveRowsDoing, folderJobsOf } from "../nodes/folderJobs";
import { liveNodeAt, rowsAfter } from "../nodes/paths";
import { applyRowMove, insertFolder } from "../nodes/rowMove";
import { queueFileLinks } from "../nodes/folderLinks";
import { livePending } from "../nodes/pendingAccess";
import { accessRowsOf, accessStateOf } from "../nodes/accessRows";
import { refreshSnapshot } from "../nodes/accessBackfill";
import { privacyEtagOf } from "../nodes/readerRules";
import { meetingPlan } from "../../../../../packages/meetings/src/months.js";


export const monthResult = v.object({ ok: v.boolean(), changed: v.boolean(), files: v.number(), more: v.boolean() });
type Result = { ok: boolean; changed: boolean; files: number; more: boolean };
const review = { ok: false, changed: false, files: 0, more: false };

export async function meetingTarget(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const w = await ctx.db.get(workspaceId);
  if (w?.kind !== "personal" || (w.meetingsFolder !== undefined && w.meetingsFolder !== "meetings")) return null;
  const row = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).unique();
  return { home: row?.home ?? "bucket", configured: w.meetingsFolder === "meetings" };
}

// The existing private layout mutation handles both storage homes. Publish
// only after the object's transaction, preserving a concurrent user setting.
export async function scaffoldMeetings(ctx: MutationCtx, id: Id<"workspaces">, dryRun: boolean, publish: boolean): Promise<Result> {
  const current = await meetingTarget(ctx, id);
  if (publish) {
    if (current?.home !== "object" || dryRun) return review;
    if (!current.configured) await ctx.db.patch(id, { meetingsFolder: "meetings", meetingsInitialBinding: undefined });
    return { ...review, ok: true };
  }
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
  const changed = !current.configured || !!old || root?.role !== "meetings" || root.access?.base !== "private" || batch.length > 0;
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
}

export const monthCounts = v.object({ changed: v.number(), files: v.number(), failed: v.number(), skipped: v.number(), review: v.number(), done: v.boolean(), cursor: v.string() });

export async function migrateMeetings(ctx: ActionCtx, dryRun: boolean, cursor?: string) {
  const page: { workspaceIds: Id<"workspaces">[]; done: boolean; cursor: string } =
    await ctx.runQuery(internal.functions.folderNumbers.workspacePage, { cursor, limit: 10 });
  const totals = { changed: 0, files: 0, failed: 0, skipped: 0, review: 0 };
  const layout = async (workspaceId: Id<"workspaces">, publish = false): Promise<Result> =>
    (await ctx.runMutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, {
      workspaceId, kind: "personal", folders: [], attempt: 0, meetingMonths: { dryRun, publish },
    })) ?? review;
  for (const workspaceId of page.workspaceIds) {
    try {
      const current: Awaited<ReturnType<typeof meetingTarget>> | FolderNumbersPlan = await ctx.runQuery(internal.functions.folderNumbers.plan, { workspaceId, meetingMonths: true });
      if (!current) { totals.skipped++; continue; }
      if (!("home" in current)) { totals.failed++; continue; }
      if (current.home === "dual") { totals.review++; continue; }
      const object = current.home === "object" ? consoleWorkspaceClient(ctx, workspaceId) : null;
      if (current.home === "object" && !object) { totals.failed++; continue; }
      let configured = current.configured;
      for (let i = 0; i < 10; i++) {
        const answer: Result = current.home === "bucket"
          ? await layout(workspaceId)
          : await object!.write.meetingMonths({ dryRun, configured });
        if (answer.ok !== true) { totals.review++; break; }
        if (object && !dryRun && !configured) {
          if (!(await layout(workspaceId, true)).ok) { totals.review++; break; }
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
}
