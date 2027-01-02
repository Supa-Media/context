/**
 * Where a workspace's small data stands (`smallDataState`,
 * `lib/schema/smallData.ts`): whether its bucket files have been imported,
 * the version of its forwarding ledger, and whether the file is owed a write
 * from it.
 *
 * Every change to the rows goes through `markLedgerChanged`, which asks for one
 * sync (`lib/smallData/sync.ts`): the import first, where it has not run,
 * then the files written from the rows. One sync is scheduled or running at
 * a time (`syncAt`); a change made while one runs is picked up by that one,
 * which goes round again when the versions moved under it.
 */

import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { DatabaseReader, MutationCtx } from "../../../_generated/server";
import { sendLedgerToObject } from "./objectLedger";

/** How long a scheduled or running sync holds the workspace before another may start. */
export const SMALL_DATA_SYNC_LEASE_MS = 5 * 60_000;

export type SmallDataState = Doc<"smallDataState">;

export async function smallDataStateOf(db: DatabaseReader, workspaceId: Id<"workspaces">): Promise<SmallDataState | null> {
  return await db
    .query("smallDataState")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/** The state row, created when the workspace has none yet. */
export async function ensureSmallDataState(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<SmallDataState> {
  const found = await smallDataStateOf(ctx.db, workspaceId);
  if (found !== null) return found;
  const id = await ctx.db.insert("smallDataState", initialState(workspaceId));
  return (await ctx.db.get(id))!;
}

function initialState(workspaceId: Id<"workspaces">) {
  return {
    workspaceId,
    forwardingVersion: 0,
    forwardingExported: 0,
    iconsVersion: 0,
    iconsExported: 0,
  };
}

/** Whether the ledger's file is behind its rows. */
export function ledgerOwed(state: SmallDataState): boolean {
  return state.forwardingExported < state.forwardingVersion;
}

/**
 * Whether the icons' file is owed to a bucket the workspace moved to. What a change owes it is the object's to know
 * (`looks.ts`), and it can't tell one bucket from the next.
 */
export function iconsOwed(state: SmallDataState): boolean {
  return state.looksCarriedAt !== undefined && state.iconsExported < state.iconsVersion;
}

/** Whether either file is. */
export function exportOwed(state: SmallDataState | null): boolean {
  return state !== null && (ledgerOwed(state) || iconsOwed(state));
}

/** Whether a sync wants to run: never imported, or a file owed a write. */
export function syncWanted(state: SmallDataState | null): boolean {
  return state === null || state.importedAt === undefined || exportOwed(state);
}

/** Whether the workspace's object has yet to be given the icons and emoji names. One whose notes live elsewhere can't be. */
async function looksOwed(ctx: MutationCtx, workspaceId: Id<"workspaces">, state: SmallDataState | null): Promise<boolean> {
  if (state?.looksCarriedAt !== undefined) return false;
  const record = await ctx.db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  return record?.home === "object";
}

function leased(state: SmallDataState | null, now: number): boolean {
  return state?.syncAt !== undefined && now - state.syncAt < SMALL_DATA_SYNC_LEASE_MS;
}

/**
 * Inspect once. Call the returned function once, in this same mutation,
 * only after confirming the workspace has storage and is eligible to run.
 */
export async function planSmallDataSync(ctx: MutationCtx, workspaceId: Id<"workspaces">, now: number) {
  const state = await smallDataStateOf(ctx.db, workspaceId);
  if (leased(state, now) || !(syncWanted(state) || (await looksOwed(ctx, workspaceId, state)))) return null;
  return async () => {
    if (state === null) await ctx.db.insert("smallDataState", { ...initialState(workspaceId), syncAt: now });
    else await ctx.db.patch(state._id, { syncAt: now });
    await ctx.scheduler.runAfter(0, internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      operation: { kind: "nodesSmallData" },
    });
  };
}

/**
 * Schedule one sync when one is wanted and none holds the workspace. A
 * workspace with no bucket bound has nothing to import from or write to, and
 * is left alone. Returns whether one was scheduled.
 */
export async function requestSmallDataSync(ctx: MutationCtx, workspaceId: Id<"workspaces">, now = Date.now()): Promise<boolean> {
  const schedule = await planSmallDataSync(ctx, workspaceId, now);
  if (!schedule) return false;
  const binding = await ctx.db
    .query("storageBindings")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .first();
  if (binding === null) return false;
  await schedule();
  return true;
}

/** The ledger changed: move its version, which owes the file a write, and ask for the sync that writes it. */
export async function markLedgerChanged(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<void> {
  const state = await ensureSmallDataState(ctx, workspaceId);
  await ctx.db.patch(state._id, { forwardingVersion: state.forwardingVersion + 1 });
  await requestSmallDataSync(ctx, workspaceId);
  // The workspace object's copy of the ledger follows every change (`objectLedger.ts`).
  await sendLedgerToObject(ctx, workspaceId);
}
