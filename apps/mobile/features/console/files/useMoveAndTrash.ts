import { useMemo } from "react";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useObjectMoves } from "./useObjectMoves";
import type { ObjectMoveBody, ObjectTrashBody } from "./objectFileOps";

const unnamed = () => null;
type Target = { workspaceId: Id<"workspaces"> };

/** Tasks, publishing and AI setup editing have a workspace id but no open file browser. */
export function useMoveAndTrash() {
  const object = useObjectMoves(unnamed);
  const move = useAction(api.functions.files.moveEntry);
  const trash = useAction(api.functions.files.trashEntry);
  return useMemo(() => ({
    moveEntry: ({ workspaceId, ...body }: Target & ObjectMoveBody) =>
      object.move(workspaceId, body, () => move({ workspaceId, ...body })),
    trashEntry: ({ workspaceId, ...body }: Target & ObjectTrashBody) =>
      object.trash(workspaceId, body, () => trash({ workspaceId, ...body })),
  }), [object, move, trash]);
}
