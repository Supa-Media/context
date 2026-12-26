import { useEffect, useMemo, useState } from "react";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { readFolder } from "../pageCache";

/** The page's depth limit stops above helpers; read only the open bot's folder. */
export function helperFolder(cardPath: string): string {
  return `${cardPath.slice(0, cardPath.lastIndexOf("/") + 1)}helpers`;
}

export async function readBotHelperNotes(source: FolderListSource, cardPath: string): Promise<readonly ListNote[] | null> {
  const folder = helperFolder(cardPath);
  const result = await readFolder(source, folder, true);
  if (!result.complete) return null;
  return result.notes.filter((note) => note.path.startsWith(`${folder}/`));
}

export function useBotHelperNotes(source: FolderListSource | undefined, cardPath: string | undefined, notes: readonly ListNote[]): readonly ListNote[] {
  const [loaded, setLoaded] = useState<{ source: FolderListSource; cardPath: string; notes: readonly ListNote[] } | null>(null);
  useEffect(() => {
    if (source === undefined || cardPath === undefined) return;
    let live = true;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void readBotHelperNotes(source, cardPath).then((found) => {
        if (live && current === request && found !== null) setLoaded({ source, cardPath, notes: found });
      }).catch(() => {});
    };
    refresh();
    const unsubscribe = source.subscribe?.(refresh);
    return () => { live = false; unsubscribe?.(); };
  }, [source, cardPath]);
  return useMemo(() => {
    if (loaded === null || loaded.source !== source || loaded.cardPath !== cardPath) return notes;
    const folder = `${helperFolder(loaded.cardPath)}/`;
    return [...notes.filter((note) => !note.path.startsWith(folder)), ...loaded.notes];
  }, [notes, loaded, source, cardPath]);
}
