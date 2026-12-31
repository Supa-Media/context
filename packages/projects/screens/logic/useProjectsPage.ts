/**
 * The Projects List's grouping and filter for one folder, remembered per viewer
 * and workspace (`viewPreferences.ts`). Held while the page is open; a folder it
 * was not chosen for reads what was remembered for that folder. With no
 * workspace (a page with no host) nothing is remembered and it opens as the
 * default: grouped by rank, unfiltered.
 */

import { useCallback, useMemo, useState } from "react";
import { DEFAULT_PROJECTS_LOOK, rememberedProjectsLook, rememberProjectsLook, type ProjectsLook } from "./viewPreferences";

export function useProjectsPage(workspaceId: string | null, folder: string): { look: ProjectsLook; choose: (next: ProjectsLook) => void } {
  const [held, setHeld] = useState<{ workspaceId: string | null; folder: string; look: ProjectsLook } | null>(null);
  const look = useMemo(() => {
    if (held?.workspaceId === workspaceId && held.folder === folder) return held.look;
    return workspaceId === null ? DEFAULT_PROJECTS_LOOK : rememberedProjectsLook(workspaceId, folder);
  }, [held, workspaceId, folder]);
  const choose = useCallback(
    (next: ProjectsLook) => {
      setHeld({ workspaceId, folder, look: next });
      if (workspaceId !== null) rememberProjectsLook(workspaceId, folder, next);
    },
    [folder, workspaceId],
  );
  return { look, choose };
}
