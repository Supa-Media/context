import { useMemo } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useObjectMoves } from "./useObjectMoves";

/** `expectedEtag`: the version the change was asked about, which the offline queue sends. */
type InWorkspace = { workspaceId: Id<"workspaces">; expectedEtag?: string };
type Move = InWorkspace & { from: string; to: string };
type Named = InWorkspace & { path: string };

/**
 * `files.moveEntry`, `trashEntry` and `archiveEntry` for whoever is not the file list (a project's tasks, the org chart's Publish, the
 * admin AI notes, the offline queue), called as those actions are: the workspace's object first, the action handed in where the object
 * leaves it there (`entryMoves.ts`). Called bare, Convex said "That file does not exist." of every note made since its
 * copy of the tree stopped (2026-12-30). `archiveEntry` is only for whoever hands `archive` in.
 */
export function useEntryMoves<M, T, A = never>(
  move: (args: Move) => Promise<M>,
  trash: (args: Named) => Promise<T>,
  archive?: (args: Named) => Promise<A>,
) {
  const moves = useObjectMoves();
  return useMemo(
    () => ({
      moveEntry: ({ workspaceId, ...body }: Move) => moves.move(workspaceId, body, () => move({ workspaceId, ...body })),
      trashEntry: ({ workspaceId, ...body }: Named) => moves.trash(workspaceId, body, () => trash({ workspaceId, ...body })),
      archiveEntry: ({ workspaceId, ...body }: Named) => moves.archive(workspaceId, body, () => archive!({ workspaceId, ...body })),
    }),
    [archive, move, moves, trash],
  );
}
