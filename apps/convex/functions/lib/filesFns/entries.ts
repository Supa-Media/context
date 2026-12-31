/**
 * Creating, moving, copying, archiving, trashing and deleting files and
 * folders from the console.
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

export async function moveEntryHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    from: string;
    to: string;
    expectedEtag?: string;
    followHeading?: boolean;
  },
): Promise<Extract<OperationResult, { kind: "moved" }>> {
  const actorUserId = await callerId(ctx);
  const { role, scope, grantedNames, actorName, wholeFolder } = await ctx.runQuery(internal.functions.files.authorizeFileAccess, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "editor",
    moving: true,
  });
  requireBotsTotalOwner(role, [args.from, args.to]);
  const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    actorName,
    operation: {
      kind: "move",
      from: args.from,
      to: args.to,
      ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
      ...(args.followHeading === true ? { followHeading: true } : {}),
      ...(wholeFolder === true ? { wholeFolder: true } : {}),
    },
  })) as Extract<OperationResult, { kind: "moved" }>;

  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "file.move",
    paths: [result.from, result.to],
    details: { files: result.paths.length },
  });
  return result;
}

export async function copyEntryHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    from: string;
    to: string;
  },
): Promise<Extract<OperationResult, { kind: "moved" }>> {
  const actorUserId = await callerId(ctx);
  const { role, scope, grantedNames, copiesIntoShared, workspaceSlug } = await ctx.runQuery(internal.functions.files.authorizeFileAccess, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "editor",
    copying: true,
  });
  requireBotsTotalOwner(role, [args.from, args.to]);
  const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    operation: { kind: "copy", from: args.from, to: args.to, intoShared: copiesIntoShared === true, ...(workspaceSlug === undefined ? {} : { workspaceSlug }) },
  })) as Extract<OperationResult, { kind: "moved" }>;

  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "file.copy",
    paths: [result.from, result.to],
    details: { files: result.paths.length },
  });
  return result;
}

export async function duplicateEntryHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    path: string;
  },
): Promise<Extract<OperationResult, { kind: "moved" }>> {
  const actorUserId = await callerId(ctx);
  const { role, scope, grantedNames, copiesIntoShared, workspaceSlug } = await ctx.runQuery(internal.functions.files.authorizeFileAccess, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "editor",
    copying: true,
  });
  requireBotsTotalOwner(role, [args.path]);
  const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    operation: { kind: "duplicate", path: args.path, intoShared: copiesIntoShared === true, ...(workspaceSlug === undefined ? {} : { workspaceSlug }) },
  })) as Extract<OperationResult, { kind: "moved" }>;

  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "file.duplicate",
    paths: [result.from, result.to],
    details: { files: result.paths.length },
  });
  return result;
}

/**
 * Archive: move into `4-archive/<timestamp>/…`, recoverable by moving it back.
 *
 * This is the destructive-looking action the console offers first, precisely
 * because it is not destructive. Requires `editor`.
 */
export async function archiveEntryHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    path: string;
    expectedEtag?: string;
  },
): Promise<Extract<OperationResult, { kind: "moved" }>> {
  const actorUserId = await callerId(ctx);
  const { role, scope, grantedNames, actorName, wholeFolder } = await ctx.runQuery(internal.functions.files.authorizeFileAccess, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "editor",
    moving: true,
  });
  requireBotsTotalOwner(role, [args.path]);
  const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    actorName,
    operation: {
      kind: "archive",
      path: args.path,
      ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
      ...(wholeFolder === true ? { wholeFolder: true } : {}),
    },
  })) as Extract<OperationResult, { kind: "moved" }>;

  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "file.archive",
    paths: [result.from, result.to],
    details: { files: result.paths.length, recoverable: true },
  });
  return result;
}

export async function trashEntryHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    path: string;
    expectedEtag?: string;
  },
): Promise<Extract<OperationResult, { kind: "moved" }>> {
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
    operation: {
      kind: "trash",
      path: args.path,
      ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
    },
  })) as Extract<OperationResult, { kind: "moved" }>;
  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "file.archive",
    paths: [result.from, result.to],
    details: { files: result.paths.length, recoverable: true, trash: true },
  });
  return result;
}

export async function restoreTrashEntryHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    from: string;
    to: string;
  },
): Promise<Extract<OperationResult, { kind: "moved" }>> {
  const actorUserId = await callerId(ctx);
  const { role, scope, grantedNames } = await ctx.runQuery(internal.functions.files.authorizeFileAccess, {
    actorUserId,
    workspaceId: args.workspaceId,
    minimum: "editor",
  });
  requireBotsTotalOwner(role, [args.from, args.to]);
  const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId: args.workspaceId,
    scope,
    grantedNames,
    operation: { kind: "restoreTrash", from: args.from, to: args.to },
  })) as Extract<OperationResult, { kind: "moved" }>;
  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "file.move",
    paths: [result.from, result.to],
    details: { files: result.paths.length, restoredFromTrash: true },
  });
  return result;
}

/**
 * Delete permanently. Requires `editor` **and** the literal confirmation
 * string, which the console only sends after the person has been told plainly
 * that the file cannot be recovered.
 *
 * Nothing this product controls is kept: no archive, and **the legacy
 * `.history/` snapshots for that path are purged too** — that last clause is the
 * one this comment used to imply and the code did not do. Nothing writes new
 * snapshots any more.
 *
 * What it cannot reach is the customer's own object versioning, which we tell
 * them to enable and cannot see or delete. `lib/fileOps.ts` has the full
 * argument, and `describeDeleteForever` is the sentence the console has to keep
 * true.
 */
export async function deleteEntryHandler(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    path: string;
    confirmation: string;
  },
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
    operation: {
      kind: "delete",
      path: args.path,
      confirmation: args.confirmation,
    },
  })) as Extract<OperationResult, { kind: "deleted" }>;

  await ctx.runMutation(internal.functions.audit.recordEvent, {
    workspaceId: args.workspaceId,
    actorUserId,
    action: "file.delete",
    paths: result.paths,
    details: { recoverable: false },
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
