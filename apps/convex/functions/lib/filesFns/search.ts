/**
 * The console's note path list and map.
 *
 * Handler bodies of functions `functions/files.ts` registers, moved verbatim;
 * the registrations (names, args, returns) stay there.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { callerId } from "./access";
import type { OperationResult } from "./operationTypes";
import { fileAccessOf } from "./fileAccess";

/**
 * The console map's graph of one workspace: every note this member's scope may
 * see, and the links between them, both ends visible. See `workspaceGraph` in
 * `lib/fileOps/graph.ts` and `docs/decisions/search.md`.
 *
 * Read-only and schedules nothing, for `notePathsHandler`'s reason: an index
 * that is behind answers `behind`, the map says it is catching up, and the
 * next ordinary search — or `maintainIndex`'s hourly reach — catches it up.
 */
export async function workspaceGraphHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    /** Every note, as path chunks: see `GRAPH_ALL_NODE_CAP`. Old clients leave it out. */
    compact?: boolean;
  },
): Promise<Extract<OperationResult, { kind: "workspaceGraph" }>> {
  const actorUserId = await callerId(ctx);
  const { scope, grantedNames } = await fileAccessOf(ctx, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "member",
  });
  const result = await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    operation: args.compact === true ? { kind: "workspaceGraph", compact: true } : { kind: "workspaceGraph" },
  });
  return result as Extract<OperationResult, { kind: "workspaceGraph" }>;
}

