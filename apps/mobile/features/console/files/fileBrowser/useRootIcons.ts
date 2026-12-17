/**
 * Gives every top-level folder that draws nothing an icon, once, from its name (`rootIcons.ts`).
 *
 * Part of `useFileBrowser`, after `useFolderJobs`, because "draws nothing" is the final `iconOf`: a built-in job's
 * icon or a default counts as an icon and is never overwritten. Only an editor's console asks, since storing an icon
 * takes the role renaming the folder takes; a reader's console never calls anything.
 */
import { useEffect, useRef } from "react";
import { fillRootIcons, rootFoldersWithoutIcon } from "../rootIcons";
import type { FileBrowserOptions, Listings } from "./types";

export interface RootIconsDeps {
  options: FileBrowserOptions;
  listings: Listings;
  iconOf: (path: string) => string | null;
  setIcon: (path: string, icon: string | null) => Promise<void>;
  suggestIcon: (path: string, set?: "context") => Promise<string | null>;
}

export function useRootIcons({ options, listings, iconOf, setIcon, suggestIcon }: RootIconsDeps): void {
  const { workspaceId, canEdit } = options;
  // Per workspace: a folder is asked at most once a session.
  const tried = useRef<{ workspaceId: string | null; paths: Set<string> }>({ workspaceId: null, paths: new Set() });
  const iconNow = useRef(iconOf);
  iconNow.current = iconOf;
  const running = useRef(false);

  const missing = rootFoldersWithoutIcon(listings, iconOf).join("\n");

  useEffect(() => {
    if (!canEdit || workspaceId === null || missing === "" || running.current) return;
    if (tried.current.workspaceId !== workspaceId) tried.current = { workspaceId, paths: new Set() };
    running.current = true;
    void fillRootIcons({
      paths: missing.split("\n"),
      tried: tried.current.paths,
      suggest: (path) => suggestIcon(path, "context"),
      set: (path, icon) => setIcon(path, icon),
      iconOf: (path) => iconNow.current(path),
    }).finally(() => {
      running.current = false;
    });
  }, [canEdit, missing, setIcon, suggestIcon, workspaceId]);
}
