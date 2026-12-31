/**
 * The staff view of the backend migration (`docs/decisions/app-and-console/
 * convex-tree.md`): where every workspace's Convex tree is, and the switch
 * that starts and stops it. Shown in admin › Search › Indexes.
 *
 * Asked for by the owner, 2026-10-12 ("visibility into the migration status
 * for the current users … being able to start and stop"). Counts, times and
 * fixed labels only: never a path, never a note's name.
 *
 * Every public function here checks staff first. Starting work only schedules
 * the credential barrier (`files.runFileOperation`), which the structure
 * tests allow a public function to trigger and never to read from.
 */

import { type Infer, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import { requireAdmin } from "./lib/admin";
import { toConvexError } from "./lib/adminFns/errors";
import { workspaceArchived } from "./lib/archivedWorkspaces";
import { migrationPaused } from "./lib/nodes/pause";
import { planSmallDataSync } from "./lib/smallData/state";
import { startIfDue } from "./pinnedAccounts";

/**
 * Which migration phase this deployment runs. Phase 3: the privacy rules held
 * here can be made the authority, with `privacy.md` written from them.
 */
export const MIGRATION_PHASE = 3;
/** Workspaces one report or one start reads: a bound on a loop, not on any deployment we have. */
export const MIGRATION_ROWS = 500;

export async function staffOnly(ctx: QueryCtx): Promise<Id<"users">> {
  try {
    return (await requireAdmin(ctx)).userId;
  } catch (error) {
    throw toConvexError(error);
  }
}

/** Every workspace with storage, a workspace once however many bindings it has. */
export async function boundWorkspaces(ctx: QueryCtx): Promise<{ ids: Id<"workspaces">[]; truncated: boolean }> {
  const ids: Id<"workspaces">[] = [];
  const seen = new Set<string>();
  let truncated = false;
  for await (const binding of ctx.db.query("storageBindings")) {
    if (seen.has(binding.workspaceId)) continue;
    if (ids.length === MIGRATION_ROWS) {
      truncated = true;
      break;
    }
    seen.add(binding.workspaceId);
    ids.push(binding.workspaceId);
  }
  return { ids, truncated };
}

/**
 * The bound workspaces the rounds and the all-workspaces buttons start work
 * on: every one but those only archived accounts hold (`lib/archivedWorkspaces.ts`).
 * One workspace's own button still reaches an archived one.
 */
export async function liveBoundWorkspaces(ctx: QueryCtx): Promise<Id<"workspaces">[]> {
  const live: Id<"workspaces">[] = [];
  for (const workspaceId of (await boundWorkspaces(ctx)).ids) {
    if (!(await workspaceArchived(ctx.db, workspaceId))) live.push(workspaceId);
  }
  return live;
}

const rowValidator = v.object({
  workspaceId: v.id("workspaces"),
  slug: v.union(v.string(), v.null()),
  /** Only archived accounts hold it, so no round starts work on it. */
  archived: v.boolean(),
  /**
   * The links, front matter and chaos details Lists, Boards, the map and the
   * chaos score read. Each workspace object reads them from the text it holds
   * (`facts-in-objects.md`), so there is nothing to fill and this is always
   * ready. It stays only for the staff page's File tree column.
   */
  facts: v.union(
    v.null(),
    v.object({
      ready: v.boolean(),
      running: v.boolean(),
      retrying: v.number(),
      retryKind: v.union(v.string(), v.null()),
      retryPasses: v.number(),
    }),
  ),
});

type Facts = Infer<typeof rowValidator>["facts"];
const FACTS_READY: Facts = { ready: true, running: false, retrying: 0, retryKind: null, retryPasses: 0 };

/** Where the migration is, for every workspace with storage. */
export const report = query({
  args: {},
  returns: v.object({
    phase: v.number(),
    paused: v.boolean(),
    changedAt: v.union(v.number(), v.null()),
    rows: v.array(rowValidator),
    truncated: v.boolean(),
  }),
  handler: async (ctx) => {
    await staffOnly(ctx);
    const switchRow = await ctx.db.query("nodeMigration").first();
    const { ids, truncated } = await boundWorkspaces(ctx);
    const rows = [];
    for (const workspaceId of ids) {
      const workspace = await ctx.db.get(workspaceId);
      if (workspace === null) continue;
      rows.push({
        workspaceId,
        slug: workspace.slug ?? null,
        archived: await workspaceArchived(ctx.db, workspace),
        facts: FACTS_READY as Facts,
      });
    }
    return {
      phase: MIGRATION_PHASE,
      paused: switchRow?.paused === true,
      changedAt: switchRow?.updatedAt ?? null,
      rows,
      truncated,
    };
  },
});

/**
 * Stop or resume what the cron starts for the pinned workspace
 * (`pinnedAccounts.startIfDue`).
 */
export const setPaused = mutation({
  args: { paused: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { paused }) => {
    const userId = await staffOnly(ctx);
    const existing = await ctx.db.query("nodeMigration").first();
    const fields = { paused, updatedAt: Date.now(), updatedBy: userId };
    if (existing === null) await ctx.db.insert("nodeMigration", fields);
    else await ctx.db.patch(existing._id, fields);
    return null;
  },
});

/**
 * The cron that keeps each workspace's icons, emoji and forwarding current
 * (`crons.ts`).
 */
export const keepCurrent = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const paused = await migrationPaused(ctx.db);
    if (!paused) await startIfDue(ctx);
    const now = Date.now();
    // The binding walk proves storage exists in this mutation. Only inspect
    // accounts for actual work.
    for (const workspaceId of (await boundWorkspaces(ctx)).ids) {
      const sync = await planSmallDataSync(ctx, workspaceId, now);
      if (!sync || (await workspaceArchived(ctx.db, workspaceId))) continue;
      await sync();
    }
    return null;
  },
});
