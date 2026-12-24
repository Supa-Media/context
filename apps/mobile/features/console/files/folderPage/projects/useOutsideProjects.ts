/**
 * The projects kept outside the Projects folder, for its List (`projectIds.ts`): read from the server when the page
 * opens, and again when the device hears of a change, at most every `AGAIN_AFTER`. Empty while unread, where the
 * server will not say, and on any page that is not the Projects folder itself.
 */

import { useEffect, useState } from "react";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { useBrowserCopy } from "../../../../offline/browserCopy";
import { cachedOutside, rememberOutside } from "../pageCache";

/** The least time between two reads. */
export const AGAIN_AFTER = 30_000;

const NONE: readonly ListNote[] = [];

export function useOutsideProjects(source: FolderListSource | undefined, on: boolean): readonly ListNote[] {
  return useOutsideProjectsState(source, on).notes;
}

/**
 * `useOutsideProjects`, and whether its first read has answered (Instant pages A4, SUPA-272): until then the List can
 * still gain rows. A failed or refused read counts as answered, since nothing more is coming.
 */
export function useOutsideProjectsState(
  source: FolderListSource | undefined,
  on: boolean,
): { readonly notes: readonly ListNote[]; readonly known: boolean } {
  const [notes, setNotes] = useState<readonly ListNote[]>(NONE);
  const [answered, setAnswered] = useState<{ readonly load: unknown } | null>(null);
  const browserCopy = useBrowserCopy();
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
          if (!live || found === null) return;
          setNotes(found);
          if (source !== undefined) rememberOutside(source, found);
        })
        .catch(() => undefined)
        .finally(() => {
          if (live) setAnswered({ load });
        });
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
  const known = load === undefined || answered?.load === load;
  // Until the read answers, a page drawn from its saved copy has the ones the copy held (`savedPage.ts`).
  const kept = browserCopy && !known ? cachedOutside(source) : undefined;
  return kept === undefined ? { notes, known } : { notes: kept, known: true };
}
