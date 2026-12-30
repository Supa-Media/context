/**
 * The projects kept outside the Projects folder, for its List (`projectIds.ts`): read from the server when the page
 * opens, and again when the device hears of a change, at most every `AGAIN_AFTER`. Empty while unread, where the
 * server will not say, and on any page that is not the Projects folder itself.
 *
 * The answer also carries what the project index says of each project's lifecycle (`indexedLifecycles.ts`, SUPA-310). A
 * change forgets it at once. Where a row draws from it, the list is then read again at once, one call in place of one per
 * row; where no row does, the wait of `AGAIN_AFTER` holds as before.
 */

import { useEffect, useState } from "react";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { useBrowserCopy } from "../../../../offline/browserCopy";
import { cachedBody, cachedOutside, readBehindIndex, rememberedElsewhere, rememberOutside } from "../pageCache";
import { baseOf } from "../sourceBase";
import { forgetIndexed, ownSheetOf, readingIndexed, rememberIndexed } from "./indexedLifecycles";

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
  given: FolderListSource | undefined,
  on: boolean,
): { readonly notes: readonly ListNote[]; readonly known: boolean } {
  // A page turning from its saved copy to the current one changes only what it may write: the read under way goes on.
  const source = given === undefined ? undefined : baseOf(given);
  const [notes, setNotes] = useState<readonly ListNote[]>(NONE);
  const [answered, setAnswered] = useState<{ readonly load: unknown } | null>(null);
  const browserCopy = useBrowserCopy();
  const load = on ? source?.loadProjects : undefined;
  useEffect(() => {
    if (load === undefined) {
      setNotes(NONE);
      return;
    }
    setNotes(NONE);
    let live = true;
    let last = 0;
    let changes = 0;
    let going = false;
    // Some row draws from the index: a project it told whose sheet the page does not hold.
    let used = false;
    const once = async (): Promise<void> => {
      last = Date.now();
      const at = changes;
      const found = await load().catch(() => null);
      if (!live) return;
      if (found !== null) {
        used = source !== undefined && found.some((note) => note.lifecycle !== undefined && cachedBody(source, ownSheetOf(note.path)) === undefined);
        // Something changed while it was on its way: its projects are drawn, its lifecycles are asked for again.
        if (at === changes && source !== undefined) {
          rememberIndexed(source, found);
          rememberedElsewhere();
          void readBehindIndex(source);
        }
        setNotes(found);
        if (source !== undefined) rememberOutside(source, found);
      }
      setAnswered({ load });
      if (at !== changes && used) await once();
    };
    const read = () => {
      going = true;
      const all = once().finally(() => {
        going = false;
      });
      if (source !== undefined) readingIndexed(source, all);
    };
    read();
    const unsubscribe = source?.subscribe?.(() => {
      changes += 1;
      forgetIndexed(source);
      if (!going && (used || Date.now() - last >= AGAIN_AFTER)) read();
    });
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [load, source]);
  const known = load === undefined || answered?.load === load;
  const answeredNotes = answered?.load === load ? notes : NONE;
  // Until the read answers, a page drawn from its saved copy has the ones the copy held (`savedPage.ts`).
  const kept = browserCopy && !known ? cachedOutside(source) : undefined;
  return kept === undefined ? { notes: answeredNotes, known } : { notes: kept, known: true };
}
