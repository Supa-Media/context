/**
 * The projects kept outside the Projects folder, for its List (`projectIds.ts`): read from the server when the page
 * opens, and again when the device hears of a change, at most every `AGAIN_AFTER`. Empty while unread, where the
 * server will not say, and on any page that is not the Projects folder itself.
 *
 * The answer also carries what the project index says of each project's lifecycle (`indexedLifecycles.ts`, SUPA-310). A
 * change forgets it at once. Where a row draws from it, the list is then read again at once, one call in place of one per
 * row; where no row does, the wait of `AGAIN_AFTER` holds as before.
 */

import { useEffect, useRef, useState } from "react";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { cachedBody, readBehindIndex, rememberedElsewhere } from "../pageCache";
import { stopsProjectRead } from "./projectIndexFailure";
import { clearIndexed, forgetIndexed, ownSheetOf, readingIndexed, rememberIndexed } from "./indexedLifecycles";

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
  const [answered, setAnswered] = useState<{ load: unknown; source?: FolderListSource } | null>(null);
  const active = useRef<FolderListSource | undefined>(undefined);
  const load = on ? source?.loadProjects : undefined;
  useEffect(() => {
    if (load === undefined) {
      if (active.current) clearIndexed(active.current, false);
      active.current = undefined;
      setAnswered(null);
      setNotes(NONE);
      return;
    }
    active.current = source;
    setNotes(NONE);
    let live = true;
    let last = 0;
    let changes = 0;
    let going = false;
    // Some row draws from the index: a project it told whose sheet the page does not hold.
    let used = false;
    let delayed: ReturnType<typeof setTimeout> | undefined;
    const once = async (followUp: boolean): Promise<void> => {
      last = Date.now();
      const at = changes;
      let found: readonly ListNote[] | null = null;
      try {
        found = await load();
      } catch (error) {
        if (!live) return;
        if (stopsProjectRead(error)) {
          used = false;
          if (source) clearIndexed(source, true);
          rememberedElsewhere();
          setNotes(NONE);
        }
      }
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
      }
      setAnswered({ load, source });
      if (at !== changes && used && found !== null) {
        if (!followUp) return once(true);
        // A busy workspace invalidated both snapshots. Coalesce the rest
        // without turning each visible card into a separate sheet read.
        if (source) clearIndexed(source, true);
        rememberedElsewhere();
        delayed = setTimeout(() => {
          delayed = undefined;
          read();
        }, AGAIN_AFTER);
      }
    };
    const read = () => {
      going = true;
      const all = once(false).finally(() => {
        going = false;
      });
      if (source !== undefined) readingIndexed(source, all);
    };
    read();
    const unsubscribe = source?.subscribe?.(() => {
      changes += 1;
      forgetIndexed(source);
      if (!going && delayed === undefined && (used || Date.now() - last >= AGAIN_AFTER)) read();
    });
    return () => {
      live = false;
      clearTimeout(delayed);
      unsubscribe?.();
    };
  }, [load, source]);
  const current = answered?.load === load && answered?.source === source;
  return { notes: load && current ? notes : NONE, known: load === undefined || current };
}
