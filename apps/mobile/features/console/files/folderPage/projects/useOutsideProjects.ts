/**
 * The projects kept outside the Projects folder, for its List (`projectIds.ts`): read from the server when the page
 * opens, and again when the device hears of a change, at most every `AGAIN_AFTER`. Empty while unread, where the
 * server will not say, and on any page that is not the Projects folder itself.
 *
 * A note's `lifecycle` is the project index's answer when it was read (SUPA-310). A change can make it old, so it is
 * dropped from every note the moment one is heard, and from an answer that was on its way then: the rows read the sheet
 * itself until the next read brings a new one. An edit is never followed by the lifecycle from before it.
 */

import { useEffect, useState } from "react";
import type { FolderListSource, ListNote } from "../../listBlock/model";

/** The least time between two reads. */
export const AGAIN_AFTER = 30_000;

const NONE: readonly ListNote[] = [];

/** `notes` with no lifecycle; the same list where none carried one, so nothing is drawn again for it. */
function withoutLifecycles(notes: readonly ListNote[]): readonly ListNote[] {
  if (notes.every((note) => note.lifecycle === undefined)) return notes;
  return notes.map(({ lifecycle: _old, ...note }) => note);
}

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
  const load = on ? source?.loadProjects : undefined;
  useEffect(() => {
    if (load === undefined) {
      setNotes(NONE);
      return;
    }
    let live = true;
    let last = 0;
    let changes = 0;
    const read = () => {
      last = Date.now();
      const at = changes;
      void load()
        .then((found) => {
          if (live && found !== null) setNotes(at === changes ? found : withoutLifecycles(found));
        })
        .catch(() => undefined)
        .finally(() => {
          if (live) setAnswered({ load });
        });
    };
    read();
    const unsubscribe = source?.subscribe?.(() => {
      changes += 1;
      setNotes(withoutLifecycles);
      if (Date.now() - last >= AGAIN_AFTER) read();
    });
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [load, source]);
  return { notes, known: load === undefined || answered?.load === load };
}
