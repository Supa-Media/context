import { useMemo } from "react";
import { useDetailsHold } from "../files/folderPage/detailsHold";
import type { HomePlaces } from "./useHomePlaces";
import type { HomeSource } from "./useHomeSource";

/**
 * Home's notes, `settled` once what the page draws first is the person's own list, and from then on for as long as
 * this workspace is open. Capped as a folder page's details are (`useDetailsHold`), so a phone with no answer draws
 * what it has. Called above the page, which is taken down while a note is open: coming back to Home waits for nothing.
 */
export function useHomeOnce(workspaceId: string, source: HomeSource, { recents }: Pick<HomePlaces, "recents">, activityLoaded: boolean): HomeSource {
  // With none of their own edits in Recent, the feed is what says whether they wrote anything, and no answer there
  // would draw everyone's newest notes first. Notes with no times, as on a Mac, are all listed by name whatever it says.
  const wrote = activityLoaded || source.undated === true || recents.some((recent) => recent.editedAt !== undefined || recent.kind === "edited");
  const waiting = useDetailsHold(workspaceId, true, source.settled !== false && wrote);
  return useMemo(() => (source.settled === !waiting ? source : { ...source, settled: !waiting }), [source, waiting]);
}
