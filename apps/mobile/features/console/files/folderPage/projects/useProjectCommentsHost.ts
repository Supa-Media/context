/**
 * What a project's panel is handed to read and write its comments (`panel/ProjectComments.tsx`), behind
 * `projects.comments` (off): the front note read and saved as the app saves any note, the viewer's `@handle` to sign
 * with, and the workspace's people for the @ list. Undefined with the flag off, or with no workspace open.
 */

import { useMemo } from "react";
import { useFlagWhereConnected } from "../../../../flags/useFlag";
import type { ProjectCommentsHost } from "../panel/ProjectComments";
import { useProjectNoteIO } from "./useProjectNoteIO";

export function useProjectCommentsHost(
  workspaceId: string | null | undefined,
  viewerName: string | undefined,
  visitor: boolean,
  members: readonly { handle?: string; name?: string }[] | undefined,
): ProjectCommentsHost | undefined {
  const on = useFlagWhereConnected("projects.comments");
  const io = useProjectNoteIO(workspaceId ?? "");
  return useMemo(
    () =>
      !on || workspaceId == null
        ? undefined
        : // Signed as the viewer's handle; a visitor and a name without one write nothing.
          { io, me: !visitor && viewerName?.startsWith("@") === true ? viewerName : null, members: members ?? [] },
    [on, workspaceId, io, visitor, viewerName, members],
  );
}

/** The lifecycle host beside it, so the note browser takes both from one place (`useProjectLifecycleHost.ts`). */
export { useProjectLifecycleHost } from "./useProjectLifecycleHost";
