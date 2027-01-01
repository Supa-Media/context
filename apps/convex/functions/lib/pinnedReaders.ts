/**
 * What somebody who reaches the pinned workspace through the pin alone may read there: the notes the owner opened
 * to All Context users, and nothing else (decided by the owner, 2026-10-19;
 * `docs/decisions/privacy-and-sharing/all-context-users.md`).
 *
 * `team` in `@context-lc` means its real members, as it does in every workspace. A pin reader is not one: they have
 * no `workspaceMembers` row (`lib/pinnedContext.ts` says why there is none), so they read the way an outsider does,
 * as a **guest**. A guest's rules are the rows rendered for guests (`renderAccess(rows, "guest")`), where `team`
 * never appears. They hold two things:
 *
 *  - `READS_AS_GUEST`, given here, which is how every reader downstream of a clearance knows to render for a guest,
 *    and which shuts `team` to them even where a reader was handed a member's rules instead (`lib/privacy.ts`).
 *  - The name of every row open to every account. Those rows live in the workspace's object and nowhere else, so its
 *    answer is the only one: laid on a session as the gateway opens the workspace (`apps/mcp/src/store/heldNames.js`
 *    `takeOpenToAll`), and asked for by a Convex action that reads as them (`workspaceObjects/rowNames.ts`
 *    `everyAccountNames`, through `fileAccessOf`). Without it they read nothing there, never more.
 *
 * ## The mark travels where a clearance's names already travel
 *
 * `grantedNames` is what every read path already passes from the place a caller is resolved
 * (`resolveFileAccess`, `contextsForGrant`) to the place a path is judged. Putting the mark there, rather
 * than in a new argument beside it, is what keeps this from being one more parameter threaded through ninety call
 * sites, any one of which could miss it.
 */

import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type { Audience } from "./nodes/rowAccess";
import { reachesPinnedContext } from "./pinnedContext";
import { READS_AS_GUEST } from "./privacy";

/** `READS_AS_GUEST` as a granted name is stored: without its `@`, as `grantedNamesFor` returns names. */
export const READS_AS_GUEST_NAME = READS_AS_GUEST.slice(1);

/**
 * What a pin reader holds in the pinned workspace as far as Convex knows, without `@`: `READS_AS_GUEST`. `null` for
 * anybody who is not a pin reader of this workspace, a real member included, so the caller resolves them as it always
 * has.
 */
export async function pinReaderNames(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
): Promise<string[] | null> {
  return (await reachesPinnedContext(ctx, workspaceId, userId)) ? [READS_AS_GUEST_NAME] : null;
}

/** Which rendering of the rows these names are judged by: a guest's when they say so (`READS_AS_GUEST`). */
export function audienceOfNames(names: Iterable<string> | undefined): Audience {
  for (const name of names ?? []) {
    if (name === READS_AS_GUEST || name === READS_AS_GUEST_NAME) return "guest";
  }
  return "member";
}
