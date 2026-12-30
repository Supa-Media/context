import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "./door";
import { objectRowOf } from "./rows";

const gatewayCategories = ["otherHome", "behind", "outbox", "sizeLimit", "noAccessSet", "objectAccess",
  "copyAccess", "invalidSnapshot", "objectHeader", "objectMoving", "objectChatHomes",
  "bothEmpty", "bothWithGrants", "grantorsEmpty", "grantorsWithGrants", "datesEmpty", "datesWithGrants"] as const;
const categories = [...gatewayCategories, "copyRead", "doorFailure", "unknownReport"] as const;

type Answer = { structure?: Record<string, number>; workspaces: number; inventory?: Record<string, number>; reason?: typeof categories[number]; refused?: string };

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

async function inspectCopy(ctx: ActionCtx, workspaceId: Id<"workspaces">, structure = false): Promise<Answer> {
  let reason: typeof categories[number] = "copyRead";
  try {
    const page = await ctx.runQuery(internal.functions.workspaceObjectsRows.rowsPage, { workspaceId, inventory: true });
    if (page.next !== null || !page.access) return { workspaces: 1, refused: "INCOMPLETE_COPY" };
    reason = "doorFailure";
    const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "mirrorInventory" });
    if (!client) return { workspaces: 1, refused: "UNVERIFIED", reason };
    const report = await client.rows.mirrorInventory({ explain: true, ...(structure ? { structure: true } : {}), rows: page.rows.map(row => objectRowOf(row, 0)), access: page.access });
    reason = "unknownReport";
    if (report?.served === false) {
      const known = gatewayCategories.find(key => key === report.reason);
      const refusal: Answer = { workspaces: 1, refused: "UNVERIFIED", reason: known ?? reason };
      if (structure && report.structure !== undefined && report.verified === undefined &&
          (known === "bothEmpty" || known === "grantorsEmpty" || known === "datesEmpty")) {
        const counts = differences(report.structure);
        if (!counts.grants_missing && !counts.grants_extra && !counts.grants_changed) refusal.structure = counts;
      }
      return refusal;
    }
    if (report?.served !== true || report.verified !== true || report.structure !== undefined) return { workspaces: 1, refused: "UNVERIFIED" };
    const inventory = differences(report);
    for (const field of ["seq", "version", "copyVersion"]) inventory[field] = count(report[field]);
    return { workspaces: 1, inventory };
  } catch {
    return { workspaces: 0, refused: "UNVERIFIED", reason };
  }
}

const totals = ["tombstones", "refused", "moves", "leftOut"];
const tables = ["rows", "settings", "grants", "pending"];
const deltas = ["missing", "extra", "changed"];

function differences(report: Record<string, unknown>): Record<string, number> {
  if (typeof report.policyChanged !== "boolean") throw new Error("Unverified policy");
  const result: Record<string, number> = { policyChanged: Number(report.policyChanged) };
  for (const field of totals) result[field] = count(report[field]);
  for (const table of tables) {
    const values = report[table] as Record<string, unknown> | undefined;
    for (const field of deltas) result[table + "_" + field] = count(values?.[field]);
  }
  return result;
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
  const fields = tables.flatMap(table => deltas.map(field => table + "_" + field));
  const metrics = [...fields, ...totals, "policyChanged"];
  inventory.structureCompared = inventory.structureChanged = 0;
  for (const field of metrics) inventory["structure_" + field] = 0;
  for (const field of [...fields, ...categories]) inventory[field] = 0;
  for (const id of page.ids) {
    const answer = await inspectCopy(ctx, id, true);
    const result = answer.inventory;
    if (!result) {
      if (answer.refused === "INCOMPLETE_COPY") inventory.incompleteCopy++;
      else {
        inventory.unverified++;
        inventory[answer.reason ?? "unknownReport"]++;
        // These snapshots still failed strict validation. Keep their counts separate.
        const partial = answer.structure;
        if (partial) {
          inventory.structureCompared++;
          for (const field of metrics) inventory["structure_" + field] += partial[field];
          if (partial.policyChanged || fields.some(field => partial[field])) inventory.structureChanged++;
        }
      }
      continue;
    }
    inventory.checked++;
    for (const field of metrics) inventory[field] += result[field];
    if (result.policyChanged || fields.some(field => result[field])) inventory.changed++;
  }
  return { workspaces: page.ids.length, inventory, done: page.done, cursor: page.done ? "" : page.cursor };
}
