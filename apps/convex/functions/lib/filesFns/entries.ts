/**
 * Creating a folder from the console, and taking a new one back.
 *
 * Handler bodies of functions `functions/files.ts` registers, moved verbatim;
 * the registrations (names, args, returns) stay there. Each one authorizes
 * through `authorizeFileAccess` before it reaches the credential barrier
 * `runFileOperation`, and records its audit event after.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { callerId } from "./access";
import type { OperationResult } from "./operationTypes";
import { requireBotsTotalOwner } from "./botsTotalGuard";

export async function createDirectoryHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    path: string;
  },
): Promise<Extract<OperationResult, { kind: "folderCreated" }>> {
  const actorUserId = await callerId(ctx);
  const { scope, grantedNames } = await ctx.runQuery(internal.functions.files.authorizeFileAccess, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "editor",
  });
  const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    operation: { kind: "createFolder", path: args.path },
  })) as Extract<OperationResult, { kind: "folderCreated" }>;

  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "folder.create",
    paths: [result.path],
  });
  return result;
}

/**
 * Undo "New folder": remove it again, only while it is still empty. See
 * `removeNewFolder` in `lib/fileOps/newFolder.ts` for what "empty" means and
 * why it is decided by the bucket rather than by what the caller can see.
 */
export async function removeNewFolderHandler(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; path: string },
): Promise<Extract<OperationResult, { kind: "deleted" }>> {
  const actorUserId = await callerId(ctx);
  const { role, scope, grantedNames } = await ctx.runQuery(internal.functions.files.authorizeFileAccess, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "editor",
  });
  requireBotsTotalOwner(role, [args.path]);
  const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    actorUserId,
    operation: { kind: "removeNewFolder", path: args.path },
  })) as Extract<OperationResult, { kind: "deleted" }>;

  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "folder.remove",
    paths: [args.path],
  });
  return result;
}
