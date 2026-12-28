import { useEffect, useMemo, useState } from "react";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { readFolder } from "../pageCache";

/** `folder`'s own notes, read now; null when the read didn't come whole. */
export async function readNotesUnder(source: FolderListSource, folder: string): Promise<readonly ListNote[] | null> {
  const result = await readFolder(source, folder, true);
  if (!result.complete) return null;
  return result.notes.filter((note) => note.path.startsWith(`${folder}/`));
}

/**
 * `notes` with `folder`'s own notes, read on their own: a page's listing stops two folders down (`pageCache.ts`
 * `PAGE_DEPTH`), and what a bot needs from lower is one known folder. Read again whenever the notes change.
 */
export function useNotesUnder(source: FolderListSource | undefined, folder: string | null, notes: readonly ListNote[]): readonly ListNote[] {
  const [loaded, setLoaded] = useState<{ source: FolderListSource; folder: string; notes: readonly ListNote[] } | null>(null);
  useEffect(() => {
    if (source === undefined || folder === null) return;
    let live = true;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void readNotesUnder(source, folder).then((found) => {
        if (live && current === request && found !== null) setLoaded({ source, folder, notes: found });
      }).catch(() => {});
    };
    refresh();
    const unsubscribe = source.subscribe?.(refresh);
    return () => { live = false; unsubscribe?.(); };
  }, [source, folder]);
  return useMemo(() => {
    if (loaded === null || loaded.source !== source || loaded.folder !== folder) return notes;
    return [...notes.filter((note) => !note.path.startsWith(`${loaded.folder}/`)), ...loaded.notes];
  }, [notes, loaded, source, folder]);
}
