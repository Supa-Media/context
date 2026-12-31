/**
 * The tree's names for the walks inside an operation (phase 4 B2 of
 * `docs/decisions/app-and-console/convex-tree.md`).
 *
 * Moving, copying and deleting a folder list every key under it
 * (`keysUnder`), and a move's link rewrite lists every note in the workspace
 * (`rewriteReferences`). Where the tree serves the workspace those listings
 * page its rows instead of the bucket: one query per two thousand names rather
 * than one bucket request per thousand, and the names the person is looking
 * at, with pending moves folded in. That second part is a correction as well
 * as a speed-up: while a folder is moving, deleting it at its new name must
 * reach the files the worker has not copied yet, and only the folded tree
 * names them there.
 *
 * Nothing about privacy changes: the walks still judge every name with
 * `canSee` over the rules the operation loaded. Reads and writes still go to
 * the store.
 *
 * **No bucket listing in its place.** A workspace the tree does not serve is
 * refused as not served. The same seam answers "is this name taken?" for every
 * write's clash check (`taken`, `lib/nodes/treeTaken.ts`, `fileOps/treeChecks.ts`),
 * so none of them GETs a name it is not writing.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { internal } from "../../../_generated/api";
import { objectCandidates, objectFactRows, objectLinking, objectMoveLinks, type FactRows } from "./objectFacts";
import type { FileStore } from "../fileOps/store";
import type { TreeNames } from "../fileOps/treeChecks";
import { notServed, servedStoreOrNotServed } from "./treeGate";

/**
 * Give `store` a `treeListing` the walks read (`namesListing`, `walk.ts`).
 * Looked up the first time a walk lists, so an operation that walks nothing
 * asks nothing. Non-enumerable, as the barrier's other seams are.
 */
export function attachTreeListing(ctx: ActionCtx, workspaceId: Id<"workspaces">, store: FileStore): void {
  let served: Promise<FileStore> | null = null;
  // Asked once per operation, the first time a rewrite wants facts: whether this workspace's notes live in its object.
  let facts: Promise<FactRows | null> | null = null;
  const objectRows = () => (facts ??= objectFactRows(ctx, workspaceId));
  const tree = () => {
    served ??= servedStoreOrNotServed(ctx, workspaceId, "member", "tree:names", true);
    return served;
  };
  const listing: TreeNames = {
    list: async (options) => await (await tree()).list(options),
    taken: async (paths) => {
      const answer = await ctx.runQuery(internal.functions.nodesGateway.taken, { workspaceId, paths: [...paths] });
      if (answer !== null) return answer;
      throw await notServed(ctx, workspaceId);
    },
    kindOf: async (path) => await ctx.runQuery(internal.functions.nodeRowMoves.kindAt, { workspaceId, path }),
    jobs: async () => await ctx.runQuery(internal.functions.nodesGateway.folderJobs, { workspaceId }),
    // A move's link rewrite reads only the notes these name (`fileOps/references.ts`).
    // Where the notes live in their object, it answers from the text it holds (`objectFacts.ts`).
    links: async ({ sources, names }) => {
      const fromObject = await objectCandidates(await objectRows(), [...sources], [...names]);
      if (fromObject !== undefined) return fromObject;
      return await ctx.runQuery(internal.functions.nodeFacts.candidates, { workspaceId, sources, names });
    },
    // Only the object looks these up; anywhere else the rewrite lists.
    moveLinks: async (ask) => await objectMoveLinks(await objectRows(), ask),
    linking: async (paths) => {
      const fromObject = await objectLinking(await objectRows(), paths);
      if (fromObject !== undefined) return fromObject;
      return await ctx.runQuery(internal.functions.nodeLinkSources.linking, { workspaceId, paths });
    },
  };
  Object.defineProperty(store, "treeListing", { value: listing, enumerable: false, configurable: true });
}
