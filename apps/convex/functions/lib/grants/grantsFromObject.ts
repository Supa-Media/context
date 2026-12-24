/**
 * An outsider's grant judged by the workspace object that holds it (`ws.grants.view`), for the three grant actions in
 * `lib/shares/grantedRead.ts` (SUPA-93 step 2, `docs/decisions/storage-and-credentials/privacy-from-the-object.md`,
 * point 6). Behind `shares.grants-from-object` (off): the same decision `authorizeGrant` gives, fed by the object's
 * own grant rows, so a grant taken back in the object closes at once and Convex's copy can stop.
 *
 * Three answers:
 * - `convex`: not the object's to judge (flag off, workspace not on its object, the reserved reviewer, or the object
 *   declined or could not be reached while Convex's copy is still kept). The caller asks Convex, as before.
 * - `refused`: every refusal alike. Also what an object that cannot answer gives once the copy has stopped: the rows
 *   in Convex are then the stale side and are never judged by.
 * - `granted`: the grant, in the shape `authorizeGrant` returns, plus a folder's visible entries when asked.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { objectDoor } from "../rowWatch/objectDoor";

export type GrantedEntry = { path: string; name: string; kind: "file" | "folder" };
export type GrantedFromObject = { path: string; kind: "file" | "folder"; names: string[]; canEdit: boolean; entries: GrantedEntry[] | null };
export type FromObject = { answer: "convex" } | { answer: "refused" } | { answer: "granted"; grant: GrantedFromObject };

type ObjectView = {
  served: boolean;
  view?: null | { path: string; kind: string; noteId?: string | null; names: string[]; mayEdit: boolean; entries?: GrantedEntry[]; more?: boolean };
};

export async function grantFromObject(
  ctx: ActionCtx,
  args: { userId: Id<"users">; workspaceId: Id<"workspaces">; noteId?: string; path?: string; list: boolean },
): Promise<FromObject> {
  const plan = await ctx.runQuery(internal.functions.grantReader.objectPlanOf, { userId: args.userId, workspaceId: args.workspaceId });
  if (plan === null || plan.reviewer) return { answer: "convex" };
  // Where Convex's rows are the stale side, "not this object's to judge" is a refusal, never a fallback.
  const declined: FromObject = plan.stale ? { answer: "refused" } : { answer: "convex" };
  let answer: ObjectView;
  try {
    answer = await objectDoor(ctx, args.workspaceId)<ObjectView>("ws.grants.view", {
      userId: args.userId,
      emails: plan.emails,
      ...(plan.blocked.length > 0 ? { blocked: plan.blocked } : {}),
      ...(args.noteId !== undefined ? { noteId: args.noteId } : { path: args.path }),
      ...(args.list ? { list: true } : {}),
    });
  } catch {
    return declined;
  }
  if (answer?.served !== true) return declined;
  const view = answer.view;
  if (view === null || view === undefined) return { answer: "refused" };
  if (view.kind !== "file" && view.kind !== "folder") return { answer: "refused" };
  // A folder listing the object cut short is not a complete listing: refuse rather than show part of one.
  if (args.list && view.kind === "folder" && view.more === true) return declined;
  const entries =
    args.list && view.kind === "folder" && Array.isArray(view.entries)
      ? view.entries.map((entry) => ({ path: entry.path, name: entry.name, kind: entry.kind === "folder" ? ("folder" as const) : ("file" as const) }))
      : null;
  return { answer: "granted", grant: { path: view.path, kind: view.kind, names: [...view.names], canEdit: view.kind === "file" && view.mayEdit === true, entries } };
}
