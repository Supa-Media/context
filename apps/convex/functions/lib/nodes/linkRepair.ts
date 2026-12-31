/**
 * A queued move's links, followed off the move's path (`functions/linkRepairs.ts`; `paths-on-read.md`,
 * "Links follow a move in the background"). Run inside the credential barrier as the `repairLinks`
 * operation, so the store, the rules rendered from the rows and the forwarding ledger are the ones every
 * other operation gets, and the tree's names and link facts are what the rewrite reads
 * (`attachTreeListing`): only the notes that can hold a link to what moved are opened.
 *
 * The queue runs it as the owner, so a private note's link to a moved note follows too, which a move made
 * through a member's connection never reached. That is safe because nothing about what was rewritten goes
 * back to the person who moved, and because a link is never pointed at a name narrower than its own note
 * (`reachableRenames` in `fileOps/references.ts`).
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { Clearance } from "../clearance";
import { loadPrivacyState } from "../fileOps/privacyState";
import { rewriteReferences } from "../fileOps/references";
import type { FileStore } from "../fileOps/store";
import { linksInObject, repairMovedLinks } from "./movedLinks";
import { pairsNow, saveNames } from "./movedNames";
import { attachTreeListing } from "./treeNames";

export interface LinkRepairResult {
  kind: "linksRepaired";
  /** Notes rewritten and links moved across them. */
  notes: number;
  links: number;
  /** The rewrite could not run (the rules unreadable, the walk too large or unfinished); the next pass tries again. */
  capped: boolean;
  /** Notes that could not be read or saved: the entry waits, and its next pass takes these alone. */
  failed: string[];
  /** Notes whose links kept changing under the object's log of moves (`movedLinks.ts`): the next pass finds them itself. */
  waiting?: number;
  /** The object has not heard everything yet: ask again soon, nothing has failed. */
  behind?: true;
}

export async function repairLinks(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  store: FileStore,
  clearance: Clearance,
  pairs: readonly { from: string; to: string }[],
  only?: readonly string[],
  inbound?: boolean,
  queued?: readonly string[],
  { onRewritten, movedOn = [], queuedAt, expire }: { onRewritten?: (path: string) => void; movedOn?: readonly string[]; queuedAt?: number; expire?: true } = {},
): Promise<LinkRepairResult> {
  // A repair was given up on: the object empties its log of moves alone (`apps/mcp/src/workspaceStore/linkSweep.js`).
  if (expire === true) {
    await linksInObject(store)?.expire();
    return { kind: "linksRepaired", notes: 0, links: 0, capped: false, failed: [] };
  }
  attachTreeListing(ctx, workspaceId, store);
  const state = await loadPrivacyState(store);
  // Rules that do not read are no rules to judge a referrer's readers by: nothing is rewritten.
  if (state.invalid) return { kind: "linksRepaired", notes: 0, links: 0, capped: true, failed: [] };
  const renames = new Map(pairs.filter((pair) => pair.from !== pair.to).map((pair) => [pair.from, pair.to]));
  // Where the object logs moves, every link that is a path is followed from its log, for this move and any other, and
  // the rewrite below keeps to bare names. No folder is guessed for a link while the log is kept.
  const links = linksInObject(store);
  const now = pairsNow(pairs, movedOn, queuedAt);
  const followed = links === null ? null : await repairMovedLinks(links, { clearance, rules: () => loadPrivacyState(store), onRewritten, pairs: now });
  if (links !== null && followed !== null) {
    const { notes, links: moved, failed: waiting, behind } = followed;
    if (behind) return { kind: "linksRepaired", notes, links: moved, capped: false, failed: [], behind: true };
    const save = saveNames(links, now, onRewritten, { clearance, rules: () => loadPrivacyState(store) });
    const rewrite = async (renames: ReadonlyMap<string, string>, paths: boolean) =>
      await rewriteReferences(store, { clearance, state: await loadPrivacyState(store), renames, only, inbound: { queued: paths ? (queued ?? null) : null, names: { save, paths } } });
    const early = await rewrite(await now.beforeLog(links), true);
    const named = await rewrite(now.renames(), false);
    return {
      kind: "linksRepaired",
      notes: notes + early.notes + named.notes,
      links: moved + early.links + named.links,
      capped: early.capped || named.capped,
      failed: [...new Set([...early.failed, ...named.failed])],
      ...(waiting > 0 ? { waiting } : {}),
    };
  }
  const done = await rewriteReferences(store, { clearance, state, renames, only, inbound: inbound ? { queued: queued ?? null } : undefined });
  return { kind: "linksRepaired", notes: done.notes, links: done.links, capped: done.capped, failed: done.failed };
}

/**
 * Queue the links of the files a move carried (`functions/linkRepairs.ts`). The move has landed: a queue
 * that cannot be reached is logged and left to forwarding, never a failed move.
 */
export async function queueLinkRepair(
  ctx: Pick<ActionCtx, "runMutation">,
  workspaceId: Id<"workspaces">,
  pairs: readonly { from: string; to: string }[],
  now: number,
): Promise<void> {
  if (pairs.length === 0) return;
  try {
    await ctx.runMutation(internal.functions.linkRepairs.enqueue, { workspaceId, pairs: pairs.map(({ from, to }) => ({ from, to })), now });
  } catch {
    console.error(JSON.stringify({ event: "linkRepairs.enqueue_failed", workspaceId, files: pairs.length }));
  }
}
