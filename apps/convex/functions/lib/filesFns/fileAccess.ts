/**
 * `files.authorizeFileAccess` for an action, with the names the workspace's rows give the caller: a note or folder they
 * were named on, by account, address or group (`@#<noteId>`). Those rows live in the workspace's object and nowhere
 * else, so a query can't read them; the action asks here (`ws.members.names`). A caller who isn't told of any is
 * refused what is held to named people, never let in: an object that can't be reached, or can't say yet, gives none.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { READS_AS_GUEST_NAME } from "../pinnedReaders";
import { everyAccountNames, rowNamesFromObject } from "../workspaceObjects/rowNames";
import type { FileAccessArgs, FileAccess } from "./access";

export async function fileAccessOf(ctx: ActionCtx, args: FileAccessArgs): Promise<FileAccess> {
  const access: FileAccess = await ctx.runQuery(internal.functions.files.authorizeFileAccess, args);
  // A reader of the pinned workspace is no member, and reads what every account does.
  const names = access.grantedNames.includes(READS_AS_GUEST_NAME)
    ? ((await everyAccountNames(ctx, args.workspaceId)) ?? [])
    : await rowNamesFromObject(ctx, args.workspaceId, args.actorUserId);
  return names.length === 0 ? access : { ...access, grantedNames: [...access.grantedNames, ...names] };
}
