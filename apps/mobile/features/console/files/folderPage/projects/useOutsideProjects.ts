/**
 * The projects kept outside the Projects folder, for its List (`projectIds.ts`): read from the server when the page
 * opens, and again when the device hears of a change, at most every `AGAIN_AFTER`. Empty while unread, where the
 * server will not say, and on any page that is not the Projects folder itself.
 */

import { useEffect, useState } from "react";
import type { FolderListSource, ListNote } from "../../listBlock/model";

/** The least time between two reads. */
export const AGAIN_AFTER = 30_000;

const NONE: readonly ListNote[] = [];

export function useOutsideProjects(source: FolderListSource | undefined, on: boolean): readonly ListNote[] {
  const [notes, setNotes] = useState<readonly ListNote[]>(NONE);
  const load = on ? source?.loadProjects : undefined;
  useEffect(() => {
    if (load === undefined) {
      setNotes(NONE);
      return;
    }
    let live = true;
    let last = 0;
    const read = () => {
      last = Date.now();
      void load()
        .then((found) => {
          if (live && found !== null) setNotes(found);
        })
        .catch(() => undefined);
    };
    read();
    const unsubscribe = source?.subscribe?.(() => {
      if (Date.now() - last >= AGAIN_AFTER) read();
    });
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [load, source]);
  return notes;
}
