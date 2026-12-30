import { useMemo, useState } from "react";
import type { FolderPageView } from "./model";
import type { BoardLoop } from "./projects/boardHead";
import { rememberView, rememberedView } from "./viewMemory";

/** The page can change workspaces or folders without remounting. The view is
 * persisted on explicit selection, while the loop lives only on this page. */
export function useFolderView(workspaceId: string | undefined, folder: string) {
  type Place = { workspaceId: string | undefined; folder: string };
  const [selected, setSelected] = useState<(Place & { view: FolderPageView }) | null>(null);
  const picked = useMemo(() => {
    if (selected && selected.workspaceId === workspaceId && selected.folder === folder) return selected.view;
    return workspaceId === undefined ? null : rememberedView(workspaceId, folder);
  }, [workspaceId, folder, selected]);
  const choose = (view: FolderPageView) => {
    setSelected({ workspaceId, folder, view });
    if (workspaceId !== undefined) rememberView(workspaceId, folder, view);
  };
  const [held, setHeld] = useState<(Place & { loop: BoardLoop }) | null>(null);
  const boardLoop: BoardLoop = held && held.workspaceId === workspaceId && held.folder === folder ? held.loop : "everything";
  const pickLoop = (loop: BoardLoop) => setHeld({ workspaceId, folder, loop });
  return { picked, choose, boardLoop, pickLoop };
}
