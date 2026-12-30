import { useEffect, useSyncExternalStore } from "react";
import { useBrowserCopy } from "../../../offline/browserCopy";
import type { FolderListSource } from "../listBlock/model";
import type { FileEntry } from "../types";
import { cachedRows, folderIsSaved, pageNotesSaved, rememberRows, subscribePageCache } from "./pageCache";
import { botsShelfOf } from "./areas/useBotsFolder";
import { areasFolderNow } from "../jobIcons/jobFoldersNow";
import { isProjectsFolder } from "./model";
import type { FolderPageHost } from "./useFolderPage";

/**
 * A folder's rows as this browser saved them when it was last open (`savedPage.ts`), while its listing is on its way;
 * null once the listing is here, with nothing saved, or with `app.browser-copy` off. A listing that lands is
 * remembered, so the page's next copy holds it.
 */
export function useSavedRows(source: FolderListSource | undefined, folder: string, listed: readonly FileEntry[] | undefined): readonly FileEntry[] | null {
  const on = useBrowserCopy();
  useEffect(() => {
    if (on && source !== undefined && listed !== undefined) rememberRows(source, folder, listed);
  }, [on, source, folder, listed]);
  const kept = () => (on && listed === undefined ? (cachedRows(source, folder) ?? null) : null);
  return useSyncExternalStore(subscribePageCache, kept, kept);
}

/**
 * Whether the page at `folder` is still drawn from this browser's saved copy: its notes, or its description's words
 * (`useFolderNotes`'s `saved`). The listing outside `FolderPage` gates row writes on this too, so a listing that has
 * landed while its notes are still on the way offers nothing to act on: the rows are current, the page is not.
 */
export function usePageSaved(source: FolderListSource | undefined, folder: string, host?: FolderPageHost): boolean {
  const on = useBrowserCopy();
  const shelf =
    host === undefined || host.personal === true || isProjectsFolder(folder) ? null : botsShelfOf(areasFolderNow(), folder);
  const directory = host?.botsByOwner !== undefined && host.botsByOwner !== false && source?.queryNotes !== undefined &&
    (folder === "bots" || /^bots\/[^/]+$/.test(folder));
  const botsRoot = shelf !== null && !directory ? areasFolderNow() : null;
  const kept = () => pageNotesSaved(source, folder, on) || (on && botsRoot !== null && folderIsSaved(source, botsRoot));
  return useSyncExternalStore(subscribePageCache, kept, kept);
}
