/**
 * A linked page's card is its cover (owner, 2026-10-27: "Team links too", on
 * which shared pages preview their cover).
 *
 * A `.page.md` note with a cover (`noteShares.pageCover`, the first screen Tex
 * drew of it) that the owner has linked unfurls with that picture rather than
 * the title card: a team link (`members`) and a link for anyone. A link for
 * named people keeps the title card, since its token reaches people who were
 * not on the list. This is the one place a card shows a note's content, and
 * it is the owner's call, recorded in
 * `docs/decisions/privacy-and-sharing/page-covers.md`: a team link's address
 * is guessable, so a team-linked page's first screen is readable by anyone
 * who guesses it. Revoking the link, or turning its title off, takes the
 * cover off the card for future crawls, as it does the title.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { hashTitle } from "../cardKey";

/** Whether a share's card may be its page's cover: a note link to a `.page.md`, for the team or for anyone. */
export function isCoverable(share: Doc<"noteShares">): boolean {
  if (share.entryKind === "folder") return false;
  if (!/\.page\.md$/i.test(share.entryPath)) return false;
  return share.recipientKind === "members" || share.recipientKind === "anyone";
}

/** The cover a live share's card shows, or `null` for the title card. The caller has checked the share is live and titled. */
export function pageCoverLeaf(share: Doc<"noteShares">): string | null {
  return isCoverable(share) && share.entryNoteId !== undefined ? (share.pageCover ?? null) : null;
}

/** The cover Convex's tree copy kept for a page until it stopped changing (2026-12-26). Goes with those rows. */
export async function coverInOldRows(db: QueryCtx["db"], workspaceId: Id<"workspaces">, noteId: string): Promise<string | undefined> {
  const rows = await db
    .query("nodes")
    .withIndex("by_workspace_noteId", (q) => q.eq("workspaceId", workspaceId).eq("noteId", noteId))
    .take(16);
  return rows.find((row) => row.goneAt === undefined && row.pageCover !== undefined)?.pageCover;
}

/**
 * The cache key a cover's card URL carries: a new cover is a new address, the
 * only invalidation the edge has. A wide card (`card-…`, a page Tex drew a
 * picture for) ends `-w`, which is how the edge says its size
 * (`infra/router/src/preview/meta.ts` `coverSize`).
 */
export function coverVersion(leaf: string): string {
  return hashTitle(`cover:${leaf}`) + (leaf.startsWith("card-") ? "-w" : "");
}
