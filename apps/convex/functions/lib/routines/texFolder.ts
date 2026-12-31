/** Where Tex's folder is, for the routine signals a file operation sends (`filesFns/fileOperationBarrier.ts`). */

import type { ActionCtx } from "../../../_generated/server";
import type { Id } from "../../../_generated/dataModel";
import { objectFactRows, objectJobs } from "../nodes/objectFacts";

/** Where Tex's folder is now, by its job in the workspace object; null when none is, or the object does not answer. */
export async function texFolderOf(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<string | null> {
  return await objectFactRows(ctx, workspaceId).then(objectJobs).then((held) => held.jobs.tex ?? null, () => null);
}
