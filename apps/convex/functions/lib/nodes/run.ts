/**
 * The Convex tree's store-side work, run inside the credential barrier
 * (`lib/filesFns/fileOperationBarrier.ts`) because it needs the
 * store the barrier opened:
 *
 *  - `nodesSmallData`: import the icons, emoji and forwarding files once, then
 *    write the files from what is held (`lib/smallData/sync.ts`), or the
 *    icons' alone behind a change to one.
 *
 * Nothing here lists the bucket to decide which names exist: rows are written
 * by the product's seam (`notes-by-id`). The sweep, the re-check and the parity
 * check were that listing, and are gone.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { FileStore } from "../fileOps";
import type { FileOperation, OperationResult } from "../filesFns/operationTypes";
import { runSmallDataSync, writeIconsFile } from "../smallData/sync";

export type NodesOperation = Extract<FileOperation, { kind: "nodesSmallData" }>;

export function isNodesOperation(operation: { kind: string }): operation is NodesOperation {
  return operation.kind === "nodesSmallData";
}

/** Run one of the tree's store-side operations with the store the barrier opened. */
export async function runNodesOperation(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; scope: "private" | "team"; operation: NodesOperation },
  store: FileStore,
): Promise<OperationResult> {
  // The icons, emoji and forwarding files: not part of the copy, so a pause never holds them back.
  return { kind: "nodesKept", complete: await (args.operation.iconsOnly === true ? writeIconsFile : runSmallDataSync)(ctx, args.workspaceId, store) };
}
