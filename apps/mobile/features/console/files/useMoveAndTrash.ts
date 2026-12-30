import { useMemo } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useObjectMoves } from "./useObjectMoves";
import type { ObjectMoveBody, ObjectTrashBody } from "./objectFileOps";

const unnamed = () => null;
type Target = { workspaceId: Id<"workspaces"> };

/** Tasks, publishing and AI setup editing have a workspace id but no open file browser. */
export function useMoveAndTrash<M, T>(
  move: (args: Target & ObjectMoveBody) => Promise<M>,
  trash: (args: Target & ObjectTrashBody) => Promise<T>,
) {
  const object = useObjectMoves(unnamed);
  return useMemo(() => ({
    moveEntry: ({ workspaceId, ...body }: Target & ObjectMoveBody) =>
      object.move(workspaceId, body, () => move({ workspaceId, ...body })),
    trashEntry: ({ workspaceId, ...body }: Target & ObjectTrashBody) =>
      object.trash(workspaceId, body, () => trash({ workspaceId, ...body })),
  }), [object, move, trash]);
}
