/**
 * How a folder's rows are drawn (their dragged order, its Sort setting), written in the workspace's object
 * (`ws.write.arrange`, `apps/mcp/src/workspaceStore/arrangeWrites.js`) once Convex's copy of the tree has stopped
 * (`copyStale`). Written to Convex's rows after that, an order never reached a note made since: it had no row here.
 *
 * The object judges the caller by its own rules; Convex's are the stale side then, so nothing here is filtered by them.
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
 * Writes `arrangement` in the object and answers true, or false where Convex's own rows are still kept and are the ones
 * to write. Throws when the object holds the tree and did not take it: a write to Convex's rows would be lost.
 */
export async function arrangeInObject(ctx: ActionCtx, workspaceId: Id<"workspaces">, reader: Reader, arrangement: Arrangement): Promise<boolean> {
  // `carry` answers `stopped` for a workspace whose copy has stopped, whatever paths it is handed.
  const copy = await ctx.runQuery(internal.functions.jobPaths.carry, { workspaceId, paths: [] });
  if (Array.isArray(copy)) return false;
  if (arrangement.order === undefined && arrangement.sort === undefined && arrangement.inside !== true) return true;
  let answer: Answer | null = null;
  try {
    const object = consoleWorkspaceClient(ctx, workspaceId, { caller: "arrangeInObject" });
    if (object !== null) answer = (await object.write.arrange({ ...arrangement, ...reader })) as Answer | null;
  } catch (error) {
    console.error("arrange_in_object_failed", { workspaceId, message: error instanceof Error ? error.name : "unknown" });
  }
  if (answer?.ok === true) return true;
  if (answer?.code === "NOT_FOUND") throw new FileOpError("FILE_NOT_FOUND", "That folder is not there any more.");
  if (answer?.code === "TOO_MANY") throw new FileOpError("PATH_INVALID", "There are too many folders inside to change at once.");
  throw new FileOpError("CONFLICT", NOT_KEPT);
}
