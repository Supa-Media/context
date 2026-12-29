import { useEffect, useSyncExternalStore } from "react";
import { useBrowserCopy } from "../../../offline/browserCopy";
import type { FolderListSource } from "../listBlock/model";
import type { FileEntry } from "../types";
import { cachedRows, pageNotesSaved, rememberRows, subscribePageCache } from "./pageCache";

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
export function usePageSaved(source: FolderListSource | undefined, folder: string): boolean {
  const on = useBrowserCopy();
  const kept = () => pageNotesSaved(source, folder, on);
  return useSyncExternalStore(subscribePageCache, kept, kept);
}
