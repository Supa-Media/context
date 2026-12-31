import { useMemo } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { gatewayOriginFrom } from "../../meetings/gateway";
import { MCP_ENDPOINT } from "../placeholderData";
import { copyThroughObject, throughObject } from "./entryMoves";
import {
  objectArchive,
  objectCopy,
  objectDuplicate,
  objectMove,
  objectRestore,
  objectTrash,
  type ObjectArchiveBody,
  type ObjectCopyBody,
  type ObjectDuplicateBody,
  type ObjectMoveBody,
  type ObjectMoveTarget,
  type ObjectMoved,
  type ObjectRestoreBody,
  type ObjectTrashBody,
} from "./objectFileOps";
import { objectNoteVisibility, type ObjectVisibility, type ObjectVisibilityBody } from "./objectNoteVisibility";

/** One identity, so what is made here keeps its own across renders. */
const NO_SLUG = () => null;

/**
 * The gateway routes for trash, restore, moves, archives, copies and duplicates, with the console grant minted for the
 * workspace they act on. A move, archive, trash or restore is made there or not at all (`entryMoves.ts`); a copy takes
 * the Convex action as `otherwise`, for what the gateway does not copy yet, and the visibility change answers `null` for it.
 * `slugOf` names a workspace by its id, so each request is addressed to it
 * (`/@slug/files/...`); it must be stable across renders (a `useCallback`), and so must `onSaid`, which hears what the
 * gateway adds to an answer for the person.
 */
export function useObjectMoves(slugOf: (workspaceId: string) => string | null = NO_SLUG, onSaid?: (line: string) => void) {
  const mintGrant = useConsoleGrant();
  const origin = gatewayOriginFrom(MCP_ENDPOINT);
  return useMemo(() => {
    const target = (workspaceId: string): ObjectMoveTarget => ({
      workspaceId,
      origin,
      slug: slugOf(workspaceId),
      ...(onSaid === undefined ? {} : { onSaid }),
      mint: (rejected?: string) =>
        mintGrant({ workspaceId: workspaceId as Id<"workspaces"> }, rejected === undefined ? false : { rejected })
          .then((grant) => grant.accessToken),
    });
    return {
      trash: (workspaceId: string, body: ObjectTrashBody): Promise<ObjectMoved> =>
        throughObject(target(workspaceId), (to) => objectTrash(to, body)),
      restore: (workspaceId: string, body: ObjectRestoreBody): Promise<ObjectMoved> =>
        throughObject(target(workspaceId), (to) => objectRestore(to, body)),
      move: (workspaceId: string, body: ObjectMoveBody): Promise<ObjectMoved> =>
        throughObject(target(workspaceId), (to) => objectMove(to, body)),
      archive: (workspaceId: string, body: ObjectArchiveBody): Promise<ObjectMoved> =>
        throughObject(target(workspaceId), (to) => objectArchive(to, body)),
      copy: <T>(workspaceId: string, body: ObjectCopyBody, otherwise: () => Promise<T>): Promise<ObjectMoved | T> =>
        copyThroughObject(target(workspaceId), (to) => objectCopy(to, body), otherwise),
      duplicate: <T>(workspaceId: string, body: ObjectDuplicateBody, otherwise: () => Promise<T>): Promise<ObjectMoved | T> =>
        copyThroughObject(target(workspaceId), (to) => objectDuplicate(to, body), otherwise),
      visibility: (workspaceId: string, body: ObjectVisibilityBody): Promise<ObjectVisibility | null> =>
        objectNoteVisibility(target(workspaceId), body),
    };
  }, [mintGrant, onSaid, origin, slugOf]);
}
