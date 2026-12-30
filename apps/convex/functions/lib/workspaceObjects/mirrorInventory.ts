import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "./door";
import { objectRowOf } from "./rows";

type Answer = { workspaces: number; inventory?: Record<string, number>; refused?: string };

/**
 * Optional diagnostic mode of workspaceObjects.parity. A single workspace, no
 * bucket, note bodies, parity writes, retries, mark changes or home switches.
 * Never counts as a clean parity check. Only known numeric fields may leave.
 */
export async function inventoryOnly(
  ctx: ActionCtx,
  { cursor, only, switchClean }: { cursor?: string; only?: string; switchClean?: boolean },
): Promise<Answer> {
  if (!only || cursor || switchClean) return { workspaces: 0, refused: "ONE_WORKSPACE_READ_ONLY" };
  try {
    const workspaceId = await ctx.runQuery(internal.functions.workspaceObjectsRows.workspaceBySlug, { slug: only });
    if (!workspaceId) return { workspaces: 0, refused: "NO_WORKSPACE" };
    const page = await ctx.runQuery(internal.functions.workspaceObjectsRows.rowsPage, { workspaceId, inventory: true });
    if (page.next !== null || !page.access) return { workspaces: 1, refused: "INCOMPLETE_COPY" };
    const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "mirrorInventory" });
    const report = await client?.rows.mirrorInventory({ rows: page.rows.map(row => objectRowOf(row, 0)), access: page.access });
    if (report?.served !== true || report.verified !== true || typeof report.policyChanged !== "boolean") return { workspaces: 1, refused: "UNVERIFIED" };
    const inventory: Record<string, number> = { policyChanged: Number(report.policyChanged) };
    for (const field of ["seq", "version", "copyVersion", "tombstones", "refused", "moves", "leftOut"]) {
      inventory[field] = count(report[field]);
    }
    for (const table of ["rows", "settings", "grants", "pending"]) {
      for (const field of ["missing", "extra", "changed"]) inventory[`${table}_${field}`] = count(report[table]?.[field]);
    }
    return { workspaces: 1, inventory };
  } catch {
    return { workspaces: 0, refused: "UNVERIFIED" };
  }
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Unverified count");
  return value;
}
