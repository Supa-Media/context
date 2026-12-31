/**
 * How a folder's rows are drawn (their dragged order, its Sort setting), written in the workspace's object
 * (`ws.write.arrange`, `apps/mcp/src/workspaceStore/arrangeWrites.js`), for a workspace whose notes live there.
 * The object judges the caller by its own rules, so nothing here is filtered by Convex's, and Convex's rows are written
 * only for a workspace not on its object yet.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { FileOpError } from "../fileOps/errors";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

/** Who is asking, as the control plane resolved them. */
type Reader = { scope: "private" | "team"; groups: string[]; userId: Id<"users"> };
type Answer = { ok?: unknown; code?: unknown };
type Arrangement = { folder: string; order?: string[]; sort?: string | null; inside?: boolean };

const NOT_KEPT = "That could not be saved just now. Try again.";

/**
 * Arranges `folder` where its rows are kept: the object, or Convex (`inRows`). Answers whether Convex's were written.
 * Throws when the object holds the tree and did not take it.
 */
export async function arrange(ctx: ActionCtx, workspaceId: Id<"workspaces">, reader: Reader, arrangement: Arrangement, inRows: () => Promise<void>): Promise<boolean> {
  const record = await ctx.runQuery(internal.functions.workspaceObjectsRows.recordFor, { workspaceId });
  if (record?.home !== "object") {
    await inRows();
    return true;
  }
  await arrangeInObject(ctx, workspaceId, reader, arrangement);
  return false;
}

async function arrangeInObject(ctx: ActionCtx, workspaceId: Id<"workspaces">, reader: Reader, arrangement: Arrangement): Promise<void> {
  // The top level's own setting is the workspace's: with nothing inside to clear, no row changes.
  if (arrangement.order === undefined && arrangement.sort === undefined && arrangement.inside !== true) return;
  let answer: Answer | null = null;
  try {
    const object = consoleWorkspaceClient(ctx, workspaceId, { caller: "arrangeInObject" });
    if (object !== null) answer = (await object.write.arrange({ ...arrangement, ...reader })) as Answer | null;
  } catch (error) {
    console.error("arrange_in_object_failed", { workspaceId, message: error instanceof Error ? error.name : "unknown" });
  }
  if (answer?.ok === true) return;
  if (answer?.code === "NOT_FOUND") throw new FileOpError("FILE_NOT_FOUND", "That folder is not there any more.");
  if (answer?.code === "TOO_MANY") throw new FileOpError("PATH_INVALID", "There are too many folders inside to change at once.");
  throw new FileOpError("CONFLICT", NOT_KEPT);
}
