/**
 * Shared with me, with each grant put through the object that judges it (SUPA-93 step 2,
 * `docs/decisions/storage-and-credentials/privacy-from-the-object.md`). The list's grants come from Convex's copy
 * (`outsiderGrantsFor`); where a workspace's object judges its grants (`grantJudgeOf`), a grant that object refuses is
 * left out, so the list never offers a note the granted read (`resolveGrant`) would refuse. Only narrows: shares, and
 * grants in a workspace Convex still judges, are as the list has them, and nothing is added.
 */

import type { Infer } from "convex/values";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { grantsTheObjectKeeps } from "../grants/fromObject";
import type { listSharedWithMeReturns } from "./recipients";

export type SharedWithMeItem = Infer<typeof listSharedWithMeReturns>[number];

export async function keptByObjects(ctx: ActionCtx, userId: Id<"users">, items: SharedWithMeItem[]): Promise<SharedWithMeItem[]> {
  const grants = new Map<Id<"workspaces">, string[]>();
  for (const item of items) {
    if (item.kind !== "grant") continue;
    grants.set(item.workspaceId, [...(grants.get(item.workspaceId) ?? []), item.noteId]);
  }
  const kept = new Map<Id<"workspaces">, Set<string> | null>();
  for (const [workspaceId, noteIds] of grants) kept.set(workspaceId, await grantsTheObjectKeeps(ctx, userId, workspaceId, noteIds));
  return items.filter((item) => {
    if (item.kind !== "grant") return true;
    const keep = kept.get(item.workspaceId);
    return keep === null || keep === undefined || keep.has(item.noteId);
  });
}
