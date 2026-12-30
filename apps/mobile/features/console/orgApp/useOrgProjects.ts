/**
 * The project index for the Organization app, in one call as it opens and again when the device hears of a change, at
 * most every `AGAIN_AFTER`: the chart only needs whose projects are whose. What was read last is kept while the source
 * lives, so opening the app again draws at once.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FolderListSource, ListNote } from "../files/listBlock/model";
import { stopsProjectRead } from "../files/folderPage/projects/projectIndexFailure";
import type { OrgHolder } from "./model";
import { NO_PROJECTS, projectsOf, type OrgProjects } from "./orgProjects";

export const AGAIN_AFTER = 60_000;

const kept = new WeakMap<FolderListSource, readonly ListNote[] | null>();

export function useOrgProjects(source: FolderListSource | undefined, holders: readonly OrgHolder[]): { readonly projects: OrgProjects; readonly again: () => void } {
  const [, setLanded] = useState(0);
  const [round, setRound] = useState(0);
  const again = useCallback(() => {
    if (source === undefined) return;
    kept.delete(source);
    setRound((n) => n + 1);
  }, [source]);
  useEffect(() => {
    if (source === undefined) return;
    let current = true;
    let last = 0;
    let going = false;
    const read = async () => {
      if (going || Date.now() - last < AGAIN_AFTER) return;
      going = true;
      last = Date.now();
      let notes: readonly ListNote[] | null = null;
      let refused = false;
      try {
        notes = await (source.loadProjects?.() ?? null);
      } catch (error) {
        refused = stopsProjectRead(error);
      }
      going = false;
      // A retired request cannot restore a snapshot after a newer refusal.
      if (!current || (notes === null && !refused && kept.get(source))) return;
      kept.set(source, notes);
      setLanded((count) => count + 1);
    };
    void read();
    const stop = source.subscribe?.(() => void read());
    return () => {
      current = false;
      stop?.();
    };
  }, [source, round]);
  const notes = source === undefined ? null : kept.get(source);
  const projects = useMemo(() => (notes === undefined ? NO_PROJECTS : projectsOf(notes, holders)), [notes, holders]);
  return { projects, again };
}
