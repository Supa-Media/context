import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "./door";
import { objectRowOf } from "./rows";

const gatewayCategories = ["otherHome", "behind", "outbox", "sizeLimit", "noAccessSet", "objectAccess",
  "copyAccess", "invalidSnapshot", "objectHeader", "objectMoving", "objectChatHomes",
  "bothEmpty", "bothWithGrants", "grantorsEmpty", "grantorsWithGrants", "datesEmpty", "datesWithGrants"] as const;
const categories = [...gatewayCategories, "copyRead", "doorFailure", "unknownReport"] as const;

type Answer = { workspaces: number; inventory?: Record<string, number>; reason?: typeof categories[number]; refused?: string };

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
    const answer = await inspectCopy(ctx, workspaceId);
    return answer.refused ? { workspaces: answer.workspaces, refused: answer.refused } : answer;
  } catch {
    return { workspaces: 0, refused: "UNVERIFIED" };
  }
}

async function inspectCopy(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<Answer> {
  let reason: typeof categories[number] = "copyRead";
  try {
    const page = await ctx.runQuery(internal.functions.workspaceObjectsRows.rowsPage, { workspaceId, inventory: true });
    if (page.next !== null || !page.access) return { workspaces: 1, refused: "INCOMPLETE_COPY" };
    reason = "doorFailure";
    const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "mirrorInventory" });
    if (!client) return { workspaces: 1, refused: "UNVERIFIED", reason };
    const report = await client.rows.mirrorInventory({ explain: true, rows: page.rows.map(row => objectRowOf(row, 0)), access: page.access });
    reason = "unknownReport";
    if (report?.served === false) {
      const known = gatewayCategories.find(key => key === report.reason);
      return { workspaces: 1, refused: "UNVERIFIED", reason: known ?? reason };
    }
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
    return { workspaces: 0, refused: "UNVERIFIED", reason };
  }
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Unverified count");
  return value;
}

/** Separate, explicitly requested read-only mode. A page cursor is private
 * workflow state. No workspace identifiers or version numbers in the totals. */
export async function inventoryPage(
  ctx: ActionCtx,
  options: { cursor?: string; only?: string; switchClean?: boolean; inspect?: boolean },
): Promise<{ workspaces: number; inventory: Record<string, number>; done: boolean; cursor: string }> {
  if (options.only !== undefined || options.switchClean || options.inspect) {
    throw new Error("INCOMPATIBLE_INVENTORY_OPTIONS");
  }
  const page = await ctx.runQuery(internal.functions.workspaceObjectsRows.workspacesPage, {
    inventory: true as const, cursor: options.cursor ?? null,
  });
  const inventory: Record<string, number> = {
    workspaces: page.ids.length, checked: 0, incompleteCopy: 0, unverified: 0, changed: 0,
    tombstones: 0, refused: 0, moves: 0, leftOut: 0, policyChanged: 0,
  };
  const fields = ["rows", "settings", "grants", "pending"].flatMap(table =>
    ["missing", "extra", "changed"].map(field => table + "_" + field));
  for (const field of [...fields, ...categories]) inventory[field] = 0;
  for (const id of page.ids) {
    const answer = await inspectCopy(ctx, id);
    const result = answer.inventory;
    if (!result) {
      if (answer.refused === "INCOMPLETE_COPY") inventory.incompleteCopy++;
      else {
        inventory.unverified++;
        inventory[answer.reason ?? "unknownReport"]++;
      }
      continue;
    }
    inventory.checked++;
    for (const field of [...fields, "tombstones", "refused", "moves", "leftOut", "policyChanged"]) inventory[field] += result[field];
    if (result.policyChanged || fields.some(field => result[field])) inventory.changed++;
  }
  return { workspaces: page.ids.length, inventory, done: page.done, cursor: page.done ? "" : page.cursor };
}
