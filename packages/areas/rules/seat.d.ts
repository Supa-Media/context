import type { Contribution, Lines, LineValue, Seat, SeatEdit } from "../../shared/src/areaLines.cjs";
import type { NoteEntry } from "../../shared/src/noteEntries.cjs";

/** What a note has to say to be read here: its path and its front matter. */
export interface AreaNote {
  readonly path: string;
  readonly updatedAt?: number;
  readonly properties: Lines;
}

export interface AreaNode {
  readonly seat: Seat;
  /** Its sub-areas, in name order. */
  readonly areas: readonly AreaNode[];
  /** Everything else directly in it: notes, pages, sheets and plain folders. `about.md` is the seat, never a row. */
  readonly files: readonly NoteEntry[];
}

/** One line a save writes; null removes it. */
type Change = readonly [string, string | readonly string[] | null];

export declare const SEAT_KEYS: readonly string[];
export declare const PEOPLE_ABOUT: readonly Change[];
export declare function contributionOf(value: LineValue | undefined): Contribution | null;
export declare function statesSeat(properties: Lines): boolean;
export declare function isArea(folder: string, root: string, notes: readonly AreaNote[]): boolean;
export declare function seatOf(folder: string, root: string, notes: readonly AreaNote[]): Seat;
export declare function areaTree(folder: string, root: string, notes: readonly AreaNote[]): AreaNode;
export declare function seatChanges(edit: SeatEdit): Change[];
