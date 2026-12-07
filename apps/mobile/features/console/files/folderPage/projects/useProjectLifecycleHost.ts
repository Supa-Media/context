/**
 * What a project's panel is handed to read and approve its lifecycle.csv (`LifecycleStatus.tsx`), behind
 * `projects.lifecycle` (staff): the file read and saved as the app saves any note, and the viewer's own
 * names and handle to match an approver by. Undefined with the flag off, or with no workspace open.
 */

import { useMemo } from "react";
import { useFlagWhereConnected } from "../../../../flags/useFlag";
import type { ProjectLifecycleHost } from "./LifecycleStatus";
import { useProjectNoteIO } from "./useProjectNoteIO";

export function useProjectLifecycleHost(
  workspaceId: string | null | undefined,
  visitor: boolean,
  members: readonly { isMe?: boolean; name?: string; handle?: string }[] | undefined,
): ProjectLifecycleHost | undefined {
  const on = useFlagWhereConnected("projects.lifecycle");
  const io = useProjectNoteIO(workspaceId ?? "");
  return useMemo(() => {
    if (!on || workspaceId == null) return undefined;
    // A visitor approves nothing; a member answers to their name and their handle.
    const me = visitor ? [] : (members ?? []).filter((member) => member.isMe === true).flatMap((member) => [member.name ?? "", member.handle ?? ""]).filter((word) => word !== "");
    return { io, me };
  }, [on, workspaceId, io, visitor, members]);
}
