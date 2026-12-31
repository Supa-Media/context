import { useMemo } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useObjectMoves } from "./useObjectMoves";

/** `expectedEtag`: the version the change was asked about, which the offline queue sends. */
type InWorkspace = { workspaceId: Id<"workspaces">; expectedEtag?: string };
type Move = InWorkspace & { from: string; to: string };
type Named = InWorkspace & { path: string };

/**
 * Move, trash and archive for whoever is not the file list (a project's tasks, the org chart's Publish, the admin AI
 * notes, the offline queue), each made in its workspace's object (`entryMoves.ts`).
 */
export function useEntryMoves() {
  const moves = useObjectMoves();
  return useMemo(
    () => ({
      moveEntry: ({ workspaceId, ...body }: Move) => moves.move(workspaceId, body),
      trashEntry: ({ workspaceId, ...body }: Named) => moves.trash(workspaceId, body),
      archiveEntry: ({ workspaceId, ...body }: Named) => moves.archive(workspaceId, body),
    }),
    [moves],
  );
}
