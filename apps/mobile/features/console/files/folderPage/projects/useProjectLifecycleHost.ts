/**
 * What a project's panel is handed to read and change its lifecycle.csv (`LifecycleStatus.tsx`), for
 * everyone (Dev2, 2026-12-07): the file read and saved as the app saves any note, and the viewer's own
 * names and handle to match an approver by. Undefined with no workspace open.
 */

import type { Id } from "@context/convex/_generated/dataModel";
import { useMemo } from "react";
import { useReadNote } from "../../useReadNote";
import { useWriteNote } from "../../useWriteNote";
import type { ProjectLifecycleHost } from "./LifecycleStatus";

export function useProjectLifecycleHost(
  workspaceId: string | null | undefined,
  visitor: boolean,
  members: readonly { isMe?: boolean; name?: string; handle?: string }[] | undefined,
): ProjectLifecycleHost | undefined {
  const readNote = useReadNote();
  const writeNote = useWriteNote();
  return useMemo(() => {
    if (workspaceId == null) return undefined;
    const id = workspaceId as Id<"workspaces">;
    // A visitor changes nothing; a member answers to their name and their handle.
    const me = visitor ? [] : (members ?? []).filter((member) => member.isMe === true).flatMap((member) => [member.name ?? "", member.handle ?? ""]).filter((word) => word !== "");
    return {
      io: {
        read: (path) => readNote({ workspaceId: id, path }),
        // No etag is a new file: Start lifecycle writes the project's own copy where none was read.
        write: (path, text, expectedEtag) => writeNote({ workspaceId: id, path, text, ...(expectedEtag === undefined ? {} : { expectedEtag }) }),
      },
      me,
    };
  }, [workspaceId, readNote, writeNote, visitor, members]);
}
