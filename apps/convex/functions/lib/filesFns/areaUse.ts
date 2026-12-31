/**
 * How much of Areas a workspace uses, in numbers, asked of its object (`apps/mcp/src/workspaceStore/areaUse.js`,
 * SUPA-553). `scripts/area-use-census.mjs` is the only caller, and this goes with it.
 */

import { type Infer, v } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

const COUNTS = ["areas", "owned", "measured", "routines", "sent", "unread"] as const;

const areaUse = v.object({ folder: v.boolean(), areas: v.number(), owned: v.number(), measured: v.number(), routines: v.number(), sent: v.number(), unread: v.number() });
export type AreaUse = Infer<typeof areaUse>;

export const areaUseValidator = v.object({ kind: v.literal("areaUse"), use: v.union(areaUse, v.null()) });

/** Null where the object can't say: not reached, or the notes don't live in it. Never read as "uses nothing". */
export async function areaUseOf(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<AreaUse | null> {
  // It answers numbers and names no note, so it is asked as the workspace itself.
  const answer = (await consoleWorkspaceClient(ctx, workspaceId, { caller: "file:areaUse" })
    ?.facts({ ask: "areaUse", scope: "private", groups: [], audience: "member" })
    .catch(() => null)) as Record<string, unknown> | null | undefined;
  if (answer?.served !== true || typeof answer.folder !== "boolean" || COUNTS.some((name) => typeof answer[name] !== "number")) return null;
  return { folder: answer.folder, ...(Object.fromEntries(COUNTS.map((name) => [name, answer[name]])) as Omit<AreaUse, "folder">) };
}
