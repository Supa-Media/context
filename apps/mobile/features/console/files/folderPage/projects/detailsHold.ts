/**
 * Instant pages A4 (SUPA-272): a Projects List or Board holds its place until each row's details are in, so rows are
 * drawn once, in their final group, instead of jumping.
 *
 * A project row is first drawn from its about.md. Its status is then derived from its own lifecycle.csv
 * (`useDerivedProjectItems`), which can move it to another group, and the projects kept outside the Projects folder
 * (`useOutsideProjects`) add rows when their read lands. Each of those moved rows the person was already reading
 * (Dev, 2026-12-21: "sometimes pages even load partially and then the page jumps as more info is loaded").
 *
 * The hold is capped at `DETAILS_WAIT_MS` from the page opening, so a slow or failed read never strands the page; it
 * then draws what it has, as before. Behind `app.instant-pages`, the runtime rollback switch: off, the page draws as
 * soon as its statuses settle, as it did.
 */

import { useEffect, useState } from "react";

/** The longest a page holds for its rows' details before it draws what it has. */
export const DETAILS_WAIT_MS = 2500;

/** Whether the page still holds: the switch is on, a detail is still on its way, and the cap has not passed. */
export function holdsForDetails(on: boolean, known: boolean, timedOut: boolean): boolean {
  return on && !known && !timedOut;
}

/**
 * `holdsForDetails` with its cap, restarted whenever `page` changes (another folder opened). Only before the page's
 * first draw: once a folder has drawn, a later change (a task made a folder, a new project) never puts it back behind
 * the loading place, which would flash the page away from under the person.
 */
export function useDetailsHold(page: string, on: boolean, known: boolean, wait: number = DETAILS_WAIT_MS): boolean {
  const [timedOutFor, setTimedOut] = useState<string | null>(null);
  const [drawnFor, setDrawn] = useState<string | null>(null);
  const holds = drawnFor !== page && holdsForDetails(on, known, timedOutFor === page);
  useEffect(() => {
    if (!holds) {
      if (drawnFor !== page) setDrawn(page);
      return;
    }
    const timer = setTimeout(() => setTimedOut(page), wait);
    return () => clearTimeout(timer);
  }, [page, holds, wait, drawnFor]);
  return holds;
}
