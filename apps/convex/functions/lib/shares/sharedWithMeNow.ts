/**
 * Shared with me's grants, put through the object that judges them (SUPA-93 step 2,
 * `docs/decisions/storage-and-credentials/privacy-from-the-object.md`). The list's grants come from Convex's copy
 * (`outsiderGrantsFor`); where a workspace's object judges its grants (`grantJudgeOf`), a grant that object refuses is
 * named here, and the app leaves it out (`useSharedWithMe.ts`), so the list never offers a note the granted read
 * (`resolveGrant`) would refuse. Only narrows: a grant in a workspace Convex still judges is never named, nor any share.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { grantsTheObjectKeeps } from "../grants/fromObject";

export interface ListedGrant {
  workspaceId: Id<"workspaces">;
  noteId: string;
}

/** Of the caller's listed grants, those the object judging their workspace refuses. */
export async function grantsTheObjectsRefuse(ctx: ActionCtx, userId: Id<"users">, grants: readonly ListedGrant[]): Promise<ListedGrant[]> {
  const byWorkspace = new Map<Id<"workspaces">, string[]>();
  for (const grant of grants) byWorkspace.set(grant.workspaceId, [...(byWorkspace.get(grant.workspaceId) ?? []), grant.noteId]);
  const refused: ListedGrant[] = [];
  for (const [workspaceId, noteIds] of byWorkspace) {
    const kept = await grantsTheObjectKeeps(ctx, userId, workspaceId, noteIds);
    if (kept === null) continue;
    for (const noteId of new Set(noteIds)) if (!kept.has(noteId)) refused.push({ workspaceId, noteId });
  }
  return refused;
}
