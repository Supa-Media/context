/**
 * What a project's panel is handed to read and write its comments (`panel/ProjectComments.tsx`), on for
 * everyone (the `projects.comments` flag launched, Dev2, 2026-12-07): the front note read and saved as the app saves any note, the viewer's `@handle` to sign
 * with, and the workspace's people for the @ list. Undefined with no workspace open.
 */

import { useMemo } from "react";
import type { ProjectCommentsHost } from "../panel/ProjectComments";
import { useProjectNoteIO } from "./useProjectNoteIO";

export function useProjectCommentsHost(
  workspaceId: string | null | undefined,
  viewerName: string | undefined,
  visitor: boolean,
  members: readonly { handle?: string; name?: string }[] | undefined,
  owner: boolean,
): ProjectCommentsHost | undefined {
  const io = useProjectNoteIO(workspaceId ?? "");
  return useMemo(
    () =>
      workspaceId == null
        ? undefined
        : // Signed as the viewer's handle; a visitor and a name without one write nothing.
          { io, me: !visitor && viewerName?.startsWith("@") === true ? viewerName : null, members: members ?? [], moderator: !visitor && owner },
    [workspaceId, io, visitor, viewerName, members, owner],
  );
}

/** The lifecycle host beside it, so the note browser takes both from one place (`useProjectLifecycleHost.ts`). */
export { useProjectLifecycleHost } from "./useProjectLifecycleHost";
