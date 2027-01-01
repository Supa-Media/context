/**
 * What an area's `about.md` says of who holds it, as anything that draws one knows it, and what the Areas app answers
 * about them. The lines are Context's to name; which folders are areas and what each one's lines come to is Areas'
 * (`packages/areas/rules/seat.js`), reached through `areasHere.ts`, so everything else draws without it.
 */

import { AREA_KEY, CONTRIBUTIONS, MODES, type Contribution, type Mode, type Seat, type SeatEdit } from "@context/shared/src/areaLines.cjs";
import type { ListNote } from "../listBlock/model";
import type { ItemEntry } from "./model";

export { AREA_KEY, CONTRIBUTIONS, MODES, type Contribution, type Mode, type Seat, type SeatEdit };

/** What each mode means, for the hover that explains it. */
export const MODE_TIPS: Readonly<Record<Mode, string>> = {
  Visionary: "Sets direction and decides what good looks like here. Kept apart because deciding what to do pulls against getting it done.",
  Manager: "Checks the work on a loop: reviews it, follows up, keeps the metric on target. Can be a person or a routine.",
  Doer: "Does the hands-on work, often where an agent like Claude Code fits. Kept apart so doing the work doesn't crowd out checking it.",
};

export interface AreaNode {
  readonly seat: Seat;
  /** Its sub-areas, in name order. */
  readonly areas: readonly AreaNode[];
  /** Everything else directly in it: notes, pages, sheets and plain folders. `about.md` is the seat, never a row. */
  readonly files: readonly ItemEntry[];
}

/** What the Areas app says of a workspace's areas. */
export interface AreaReader {
  /** Whether `folder` is an area of the Areas folder `root`. */
  readonly isArea: (folder: string, root: string, notes: readonly ListNote[]) => boolean;
  readonly seatOf: (folder: string, root: string, notes: readonly ListNote[]) => Seat;
  /** `folder` and everything under it, area inside area. */
  readonly areaTree: (folder: string, root: string, notes: readonly ListNote[]) => AreaNode;
}
