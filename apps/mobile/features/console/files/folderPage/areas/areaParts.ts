/**
 * The parts of an area's screens that say who holds it and what they may decide. They are Organization's, so Areas says
 * here what each is given and `../AreasPage.tsx` hands them in: nothing in this folder reads that one.
 */

import type { ComponentType } from "react";
import type { OwnerSearch } from "../../owners";
import type { Card } from "../cards";
import type { Face } from "../Glyphs";
import type { PanelSeatTools } from "../holderTools";
import type { Seat, SeatEdit } from "../areaSeat";

/** Writes some of the seat's lines, and any cards that changed with them. */
export type SeatWrite = (patch: Partial<SeatEdit>, cards?: readonly Card[]) => void;

export interface AreaParts {
  /** The side panel's Owner section. */
  Owner: ComponentType<{
    seat: Seat;
    tools: PanelSeatTools;
    canEdit: boolean;
    faceOf: (owner: string | null) => Face;
    /** "Held through Leadership", when the owner comes from an area above. */
    inherited: string | null;
    write: SeatWrite;
  }>;
  /** The side panel's Needs approval section. */
  Rules: ComponentType<{ seat: Seat; canEdit: boolean; write: SeatWrite }>;
  /** The pop-up that edits the whole seat. */
  SeatEditor: ComponentType<{
    seat: Seat;
    cardFor: (holder: string, kind: Card["kind"]) => Card;
    isAgent: (owner: string) => boolean;
    people: OwnerSearch;
    agents: readonly string[];
    label: (owner: string) => string;
    canEdit: boolean;
    /** Resolves a problem sentence, or null when saved. */
    onSave: (edit: SeatEdit, cards: readonly Card[]) => Promise<string | null>;
    onClose: () => void;
    /** "metric" opens with an empty metric row ready. */
    start?: "metric";
  }>;
}
