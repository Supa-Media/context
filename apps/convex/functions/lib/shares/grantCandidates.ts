/**
 * Shared with me's grant candidates from the person object (SUPA-93 step 2, `docs/decisions/storage-and-credentials/
 * privacy-from-the-object.md` decision 2): the caller's person object holds a `sharedToMe` row for each note or folder
 * shared with them, and a row that came by a grant (`via: "grant"`) names a candidate. Convex's global `nodeAccess`
 * indexes (`outsiderGrantsFor`) are then not the place to look.
 *
 * A candidate is a locator, never a permission: each is still put through its workspace object's own answer
 * (`grantsTheObjectKeeps`, `ws.grants.view`) before the list shows it. This file only finds them.
 *
 * - Flag `shares.grants-from-object` off for the caller: `null`, and the list stays as it is (Convex's indexes).
 * - On: the object's rows. An object that cannot be reached throws (`ObjectUnreachable`); nothing is answered from Convex.
 * - Rows without `via: "grant"`, or naming a folder, are left out here: shares are not grants, and a folder's row id
 *   is not a note id the grant view takes.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { objectDoor } from "../rowWatch/objectDoor";

export interface GrantCandidate {
  workspaceId: Id<"workspaces">;
  noteId: string;
}

const PAGE = 500;
/** Pages read at most: a person sharing more than this many rows is cut off, never read without end. */
const MAX_PAGES = 20;
const SHARED_LIST = "person.shared.list";

type Page = { rows?: unknown[]; next?: string | null };

/** The grants the person object lists for its owner, deduplicated, or `null` where the flag is off. */
export async function grantCandidatesFromPerson(
  ctx: ActionCtx,
  personalWorkspaceId: Id<"workspaces">,
  on: boolean,
): Promise<GrantCandidate[] | null> {
  if (!on) return null;
  const call = objectDoor(ctx, personalWorkspaceId, { caller: "grants.candidates" });
  const seen = new Set<string>();
  const out: GrantCandidate[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer: Page = await call<Page>(SHARED_LIST, { after, limit: PAGE });
    for (const row of answer.rows ?? []) {
      if (row === null || typeof row !== "object") continue;
      const { via, noteId, fromWorkspaceId } = row as Record<string, unknown>;
      if (via !== "grant" || typeof noteId !== "string" || typeof fromWorkspaceId !== "string") continue;
      const key = `${fromWorkspaceId}\u0000${noteId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ workspaceId: fromWorkspaceId as Id<"workspaces">, noteId });
    }
    if (answer.next === null || answer.next === undefined) return out;
    after = answer.next;
  }
  return out;
}
