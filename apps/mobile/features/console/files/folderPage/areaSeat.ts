/**
 * What an area's `about.md` says of who holds it, as anything that draws one knows it, and what the Areas app answers
 * about them. The lines are Context's to name; which folders are areas and what each one's lines come to is Areas'
 * (`areas/seat.ts`), reached through `areasHere.ts`, so everything else draws without it.
 */

import type { Metric } from "../data/metricLines";
import type { ListNote } from "../listBlock/model";
import type { ItemEntry } from "./model";

/** The three mode labels, in the order they are drawn. Labels, never rules. */
export const MODES = ["Visionary", "Manager", "Doer"] as const;

export type Mode = (typeof MODES)[number];

/** What each mode means, for the hover that explains it. */
export const MODE_TIPS: Readonly<Record<Mode, string>> = {
  Visionary: "Sets direction and decides what good looks like here. Kept apart because deciding what to do pulls against getting it done.",
  Manager: "Checks the work on a loop: reviews it, follows up, keeps the metric on target. Can be a person or a routine.",
  Doer: "Does the hands-on work, often where an agent like Claude Code fits. Kept apart so doing the work doesn't crowd out checking it.",
};

/** Says outright whether a folder is an area: `area: false` keeps a folder in the Areas folder plain. */
export const AREA_KEY = "area";

/**
 * How an area helps the workspace's objective, one word in its `about.md`,
 * `contributes: drives` (Dev2, 2026-11-29: an optional detail in the side
 * panel, never on the card). A word, never a sum: no number is added up
 * from an area into the objective.
 */
export const CONTRIBUTIONS = [
  { word: "adds up", detail: "Its number is part of the objective's number." },
  { word: "converts", detail: "Turns people it reaches into the objective's people." },
  { word: "drives", detail: "Should move the objective; a hunch until the numbers show it." },
  { word: "protects", detail: "A limit to keep while chasing the objective, like a margin floor." },
  { word: "comes first", detail: "Has to happen before other areas can move." },
] as const;

export type Contribution = (typeof CONTRIBUTIONS)[number]["word"];

export interface Seat {
  /** The area's folder path. */
  readonly folder: string;
  /** The folder's name as drawn. */
  readonly name: string;
  /** The note the seat's lines are written to, and whether writing creates it. */
  readonly about: { readonly target: string; readonly creates: boolean };
  /** The owner this folder names itself; null when it names none. */
  readonly ownOwner: string | null;
  /** Who holds it: its own owner, else the nearest area above that names one. */
  readonly owner: string | null;
  /** The area the owner comes from when it is not this one; null when it is its own or nobody's. */
  readonly ownerFrom: string | null;
  /**
   * The one bot (or Tex) that acts for this area's person owner here, with the
   * area's modes and approval rules (the owner, 2026-11-25: "1 delegate per
   * area"). A person is never one, and an area a bot owns has none.
   */
  readonly delegate: string | null;
  readonly modes: readonly Mode[];
  readonly metrics: readonly Metric[];
  readonly approvals: readonly string[];
  /** How it helps the objective (`contributes:`); null or absent when it says none. */
  readonly contributes?: Contribution | null;
}

export interface AreaNode {
  readonly seat: Seat;
  /** Its sub-areas, in name order. */
  readonly areas: readonly AreaNode[];
  /** Everything else directly in it: notes, pages, sheets and plain folders. `about.md` is the seat, never a row. */
  readonly files: readonly ItemEntry[];
}

/** The edits a seat pop-up saves. */
export interface SeatEdit {
  readonly owner: string | null;
  readonly delegate: string | null;
  readonly modes: readonly Mode[];
  readonly metrics: readonly Metric[];
  readonly approvals: readonly string[];
  /** Absent leaves the `contributes:` line as it is; null removes it. */
  readonly contributes?: Contribution | null;
}

/** What the Areas app says of a workspace's areas. */
export interface AreaReader {
  /** Whether `folder` is an area of the Areas folder `root`. */
  readonly isArea: (folder: string, root: string, notes: readonly ListNote[]) => boolean;
  readonly seatOf: (folder: string, root: string, notes: readonly ListNote[]) => Seat;
  /** `folder` and everything under it, area inside area. */
  readonly areaTree: (folder: string, root: string, notes: readonly ListNote[]) => AreaNode;
}
