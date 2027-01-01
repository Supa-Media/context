/**
 * The names a workspace's rows give one of its members (`#<noteId>`, and `#<noteId>!edit` for edit), without `@`, from
 * the workspace's object (`apps/mcp/src/workspaceStore/bindingRows.js` `peopleAnswer`). None for somebody who is no
 * member there, and none where the object can't be reached or can't say yet.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { consoleWorkspaceClient } from "./door";

/** Somebody waits on every call this is for. */
const ASK_MS = 10_000;

type People = { people?: Array<{ userId?: string; names?: string[] }> };

export async function rowNamesFromObject(ctx: ActionCtx, workspaceId: Id<"workspaces">, userId: Id<"users">): Promise<string[]> {
  try {
    const answer = (await consoleWorkspaceClient(ctx, workspaceId, { caller: "names", timeoutMs: ASK_MS })?.members.names([userId])) as People | undefined;
    const person = answer?.people?.find((each) => each.userId === userId);
    return Array.isArray(person?.names) ? person.names.map((name) => name.replace(/^@/, "")) : [];
  } catch {
    return [];
  }
}

/**
 * The names of the rows open to every account (`#<noteId>`), which only the pinned workspace has: what somebody reads
 * there who is no member. `null` where the object can't be reached or can't say yet.
 */
export async function everyAccountNames(ctx: ActionCtx, workspaceId: Id<"workspaces">, timeoutMs = ASK_MS): Promise<string[] | null> {
  try {
    const answer = (await consoleWorkspaceClient(ctx, workspaceId, { caller: "names", timeoutMs })?.members.everyAccount()) as { everyAccount?: string[] | null } | undefined;
    return Array.isArray(answer?.everyAccount) ? answer.everyAccount.map((name) => name.replace(/^@/, "")) : null;
  } catch {
    return null;
  }
}
