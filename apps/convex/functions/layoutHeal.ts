/**
 * Starting folders for a personal workspace that never got them.
 *
 * A personal workspace's first check lays out the five standard folders (`managedProvisioningFns/complete.ts`). Until
 * 2026-12-01 that check saw Context's own first notes (the activity log, Tex's notes), called the bucket somebody's
 * context and laid out nothing, so every new account had no folders. The check now leaves those notes out
 * (`lib/scaffold/detect.ts`); this heals any workspace left without them, then or later (Dev, 2026-12-01: "lets make
 * this self healing").
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalQuery, type DatabaseReader } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { scaffoldFiles } from "./lib/scaffold/run";
import { copyStale } from "./lib/nodes/treeCopyStop";

/** Preserve the operator workflow's cap. The daily backstop continues through every page. */
const DAILY_PAGE = 50;
const RELAY_LAYOUT_SCAN = 1000;
/** A layout queued this recently is still on its way, or was refused this hour: not asked for again. */
const RELAY_LAYOUT_PAUSE_MS = 60 * 60 * 1000;

/** The files of the standard layout, by name. */
const STANDARD_FILES: ReadonlySet<string> = new Set(scaffoldFiles("para").map((file) => file.key));

/** Rows read per path range: enough to find a live one among a few trashed ones. */
const ROWS_PER_RANGE = 20;

/**
 * Whether the workspace's only live rows are Context's own: `activity.md`, and `tex` and everything under it. Read
 * as the four path ranges around those, so a large `tex/` costs nothing.
 */
export async function onlyProductRows(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<boolean> {
  // A single live row settles it. A full range cannot prove absence, so refuse
  // rather than treating a page of trashed rows as an empty workspace.
  const candidates = [
    () => db.query("nodes").withIndex("by_workspace_path", q => q.eq("workspaceId", workspaceId).gt("path", "activity.md").lt("path", "tex")),
    () => db.query("nodes").withIndex("by_workspace_path", q => q.eq("workspaceId", workspaceId).lt("path", "activity.md")),
    () => db.query("nodes").withIndex("by_workspace_path", q => q.eq("workspaceId", workspaceId).gt("path", "tex").lt("path", "tex/")),
    () => db.query("nodes").withIndex("by_workspace_path", q => q.eq("workspaceId", workspaceId).gte("path", "tex0")),
  ];
  for (const range of candidates) {
    const page = await range().take(ROWS_PER_RANGE);
    if (page.length === ROWS_PER_RANGE || page.some(row => row.goneAt === undefined)) return false;
  }
  return true;
}

/**
 * Heal a personal workspace that never got its five starting folders after verification, daily and by hand
 * (`relay-missing-layouts.yml`, with `since` and `dryRun`). Counts only.
 *
 * Until 2026-12-01 a new account's first check saw Context's own first notes and laid out nothing. This asks that
 * check again, with the layout, for a connected personal workspace meant to start with the standard folders that
 * was never laid out (`existing-context` or `empty`) and whose only rows are the activity log and Tex's. It only ever
 * adds: the scaffold's guards refuse over any note of the person's and never write a key that exists, so a second
 * run changes nothing. A workspace with anything of its owner's in it is never queued, so this does not repeat.
 */
export const relayMissingLayouts = internalMutation({
  args: {
    since: v.optional(v.number()), dryRun: v.optional(v.boolean()),
    workspaceId: v.optional(v.id("workspaces")), page: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({ looked: v.number(), queued: v.number() }),
  handler: async (ctx, { since, dryRun, workspaceId, page }): Promise<{ looked: number; queued: number }> => {
    const daily = workspaceId === undefined && page !== undefined
      ? await ctx.db.query("storageBindings").order("desc").paginate({ cursor: page, numItems: DAILY_PAGE })
      : null;
    if (daily && !daily.isDone && !dryRun) {
      await ctx.scheduler.runAfter(0, internal.functions.layoutHeal.relayMissingLayouts, { page: daily.continueCursor, since });
    }
    const bindings = workspaceId !== undefined
      ? await ctx.db.query("storageBindings").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).take(1)
      : daily?.page ?? await ctx.db.query("storageBindings").order("desc").take(RELAY_LAYOUT_SCAN);
    const now = Date.now();
    let looked = 0;
    let queued = 0;
    for (const binding of bindings) {
      if (binding.createdAt < (since ?? 0)) continue;
      looked += 1;
      if (binding.status !== "connected") continue;
      if (binding.scaffoldReason !== "existing-context" && binding.scaffoldReason !== "empty") continue;
      if (typeof binding.layoutHealAt === "number" && now - binding.layoutHealAt < RELAY_LAYOUT_PAUSE_MS) continue;
      const workspace = await ctx.db.get(binding.workspaceId);
      if (workspace === null || workspace.kind !== "personal" || workspace.structureTemplate !== "para") continue;
      // Off Convex (SUPA-93): `onlyProductRows` reads Convex's copy of the tree. Once that copy has stopped for a
      // workspace on its object, notes made since are not in it, so it cannot say the person has none: no layout is
      // asked for.
      if (await copyStale(ctx, binding.workspaceId)) continue;
      if (!(await onlyProductRows(ctx.db, binding.workspaceId))) continue;
      queued += 1;
      if (dryRun === true) continue;
      // `layoutHealAt` is the pause, and `recordVerification` never clears it: a refused layout is asked again
      // only after the hour. `scaffoldQueuedAt` stays set too, because the console shows "setting up your folders"
      // while a layout is in flight, and a heal-written layout is one.
      await ctx.db.patch(binding._id, { scaffoldQueuedAt: now, layoutHealAt: now });
      const delay = queued * 2_000;
      await ctx.scheduler.runAfter(delay, internal.functions.provisioning.verifyStorageBinding, {
        workspaceId: binding.workspaceId,
        structure: { template: "para", folders: [], kind: "personal" },
        // A transient storage failure is retried for a minute, as the other callers do, rather than marking a
        // working binding `error`.
        retryUntil: now + delay + 60_000,
      });
    }
    return { looked, queued };
  },
});

/**
 * Why a workspace without its folders was not laid out: for each one `relayMissingLayouts` would look at (before
 * its rows check), how many live rows it has of each kind, and the top-level names of the rows that are not
 * Context's own. Names only reach a staging log (`relay-missing-layouts.yml` prints counts alone on production).
 */
export const explainMissing = internalQuery({
  args: { since: v.optional(v.number()) },
  returns: v.array(
    v.object({
      reason: v.string(),
      queuedAgoMs: v.union(v.number(), v.null()),
      lastError: v.boolean(),
      dot: v.number(),
      tex: v.number(),
      activity: v.number(),
      other: v.number(),
      otherTop: v.array(v.string()),
      witness: v.union(v.string(), v.null()),
      missing: v.array(v.string()),
    }),
  ),
  handler: async (ctx, { since }) => {
    const bindings = await ctx.db.query("storageBindings").order("desc").take(RELAY_LAYOUT_SCAN);
    const now = Date.now();
    const out = [];
    for (const binding of bindings) {
      if (binding.createdAt < (since ?? 0) || binding.status !== "connected") continue;
      if (binding.scaffoldReason === "created") continue;
      const workspace = await ctx.db.get(binding.workspaceId);
      if (workspace === null || workspace.kind !== "personal" || workspace.structureTemplate !== "para") continue;
      const rows = await ctx.db
        .query("nodes")
        .withIndex("by_workspace_path", (q) => q.eq("workspaceId", binding.workspaceId))
        .take(300);
      const live = rows.filter((row) => row.goneAt === undefined);
      const top = (path: string) => path.split("/")[0];
      const isTex = (path: string) => top(path) === "tex";
      const isDot = (path: string) => path.split("/").some((part) => part.startsWith("."));
      const others = live.filter((row) => !isDot(row.path) && !isTex(row.path) && row.path !== "activity.md");
      // A layout that landed in part has some of its folders, and says which it is short (`missing`).
      if (binding.scaffoldReason !== "partial" && others.some((row) => ["inbox", "projects", "areas", "resources", "archive"].includes(row.path))) continue;
      out.push({
        reason: binding.scaffoldReason ?? "none",
        queuedAgoMs: typeof binding.scaffoldQueuedAt === "number" ? now - binding.scaffoldQueuedAt : null,
        lastError: typeof binding.lastError === "string" && binding.lastError !== "",
        dot: live.filter((row) => isDot(row.path)).length,
        tex: live.filter((row) => isTex(row.path)).length,
        activity: live.filter((row) => row.path === "activity.md").length,
        other: others.length,
        otherTop: [...new Set(others.map((row) => top(row.path)))].slice(0, 20),
        witness: binding.scaffoldWitness ?? null,
        // Our own standard names only: a list left by a folder layout of the owner's can hold their words.
        missing: (binding.scaffoldMissing ?? []).filter((key) => STANDARD_FILES.has(key)),
      });
    }
    return out;
  },
});

/** What made the last layout attempt refuse (`lib/scaffold/step.ts`). Key names only. INTERNAL. */
export const recordWitness = internalMutation({
  args: { workspaceId: v.id("workspaces"), witness: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, witness }) => {
    const binding = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (binding !== null) await ctx.db.patch(binding._id, { scaffoldWitness: witness });
    return null;
  },
});

/**
 * How long setting up a new personal workspace takes (Billy t114, 2026-12-01: "setup should take a couple of
 * seconds"). For each personal workspace made since `since`, newest first: every audit action in its first 30
 * minutes and when its first starting folder's row appeared, as milliseconds after the workspace was made, plus how
 * long its owner's account existed before it. Action names and times only. INTERNAL; run from
 * `relay-missing-layouts.yml` with `timings`.
 */
export const setupTimings = internalQuery({
  args: { since: v.number(), limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      accountToClaimMs: v.union(v.number(), v.null()),
      steps: v.array(v.object({ action: v.string(), ms: v.number() })),
      foldersMs: v.union(v.number(), v.null()),
      boundMs: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, { since, limit }) => {
    const workspaces = await ctx.db
      .query("workspaces")
      .order("desc")
      .filter((q) => q.and(q.gte(q.field("_creationTime"), since), q.eq(q.field("kind"), "personal")))
      .take(Math.min(limit ?? 25, 50));
    const out = [];
    for (const workspace of workspaces) {
      const born = workspace._creationTime;
      const events = await ctx.db
        .query("auditEvents")
        .withIndex("by_workspace_at", (q) =>
          q.eq("workspaceId", workspace._id).gte("at", born - 60_000).lte("at", born + 30 * 60_000),
        )
        .take(60);
      const inbox = await ctx.db
        .query("nodes")
        .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspace._id).eq("path", "inbox"))
        .first();
      const binding = await ctx.db
        .query("storageBindings")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
        .first();
      const owner = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
        .first();
      const user = owner === null ? null : await ctx.db.get(owner.userId);
      out.push({
        accountToClaimMs: user === null ? null : born - user._creationTime,
        steps: events.map((event) => ({ action: event.action, ms: event.at - born })),
        foldersMs: inbox === null ? null : inbox._creationTime - born,
        boundMs: binding === null ? null : binding.createdAt - born,
      });
    }
    return out;
  },
});

/**
 * How long a Gmail connect takes, step by step (Billy, 2026-12-01: the first connect sat about 70 s on "Finishing up
 * with Google" on staging). For each Gmail connect started since `since`, oldest first: seconds from start to coming
 * back from Google (the person at Google's screens), and from coming back to the connection being bound
 * (`exchangeAndBind`: the code exchange and Gmail's first read), or the failure's cause, with when it started so a
 * reported slow run can be found. Outcomes and times only.
 */
export const gmailConnectTimings = internalQuery({
  args: { since: v.number() },
  returns: v.array(
    v.object({
      startedAt: v.number(),
      atGoogleMs: v.union(v.number(), v.null()),
      bindMs: v.union(v.number(), v.null()),
      outcome: v.string(),
      cause: v.optional(v.string()),
      firstForPerson: v.boolean(),
    }),
  ),
  handler: async (ctx, { since }) => {
    const events = await ctx.db
      .query("texOnboardingEvents")
      .withIndex("by_at", (q) => q.gte("at", since))
      .take(2000);
    const gmail = events.filter((event) => event.kind === "connect" && event.name === "gmail");
    const open = new Map<string, { started: number; returned?: number }>();
    const seen = new Set<string>();
    const out = [];
    for (const event of gmail) {
      const person = event.userId as string;
      if (event.outcome === "started") {
        open.set(person, { started: event.at });
        continue;
      }
      const attempt = open.get(person);
      if (attempt === undefined) continue;
      if (event.outcome === "returned") {
        attempt.returned = event.at;
        continue;
      }
      out.push({
        startedAt: attempt.started,
        atGoogleMs: attempt.returned === undefined ? null : attempt.returned - attempt.started,
        bindMs: attempt.returned === undefined ? null : event.at - attempt.returned,
        outcome: event.outcome ?? "unknown",
        ...(event.cause === undefined ? {} : { cause: event.cause }),
        firstForPerson: !seen.has(person),
      });
      seen.add(person);
      open.delete(person);
    }
    for (const attempt of open.values()) {
      out.push({ startedAt: attempt.started, atGoogleMs: attempt.returned === undefined ? null : attempt.returned - attempt.started, bindMs: null, outcome: "unfinished", firstForPerson: false });
    }
    return out;
  },
});
