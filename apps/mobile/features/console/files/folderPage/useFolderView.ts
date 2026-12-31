import { useMemo, useState } from "react";
import type { FolderPageView } from "./model";
import { folderApp } from "./appHost/appViews";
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
  const [held, setHeld] = useState<(Place & { loop: string }) | null>(null);
  const boardLoop: string = held && held.workspaceId === workspaceId && held.folder === folder ? held.loop : (folderApp.board.loops[0]?.loop ?? "");
  const pickLoop = (loop: string) => setHeld({ workspaceId, folder, loop });
  return { picked, choose, boardLoop, pickLoop };
}
