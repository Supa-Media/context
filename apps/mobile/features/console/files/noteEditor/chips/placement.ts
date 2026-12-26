import type { FolderListSource } from "../../listBlock/model";
import type { PropertyRow } from "../propertyEdit";
import type { SetProperty } from "../PropertyFields";
import type { ChipEdit } from "./PropertyChips";

/** "Claude changed this at 9:31", and where the rest of the activity is. */
export interface LastChange {
  readonly text: string;
  readonly onOpen?: () => void;
}

/** What either placement of the chips is handed (`ChipsPlacement.tsx`, `.web.tsx`). */
export interface ChipsPlacementProps {
  /** The element the web editor keeps under the title; null on native. */
  host: HTMLElement | null;
  /** The note's own margin, for native's row over the editor. */
  gutter: number;
  /** A phone's density, which has no hover. */
  compact: boolean;
  text: string;
  path: string;
  now: number;
  edit: ChipEdit | undefined;
  source: FolderListSource | undefined;
  /** Whether the common properties are read out on the line (`chipsFit`). */
  offers: boolean;
  /** Whether an empty line keeps its height. Not on a note just made on a phone, where nothing can appear on it. */
  keepsRoom: boolean;
  rows: PropertyRow[];
  onSet?: SetProperty;
  addAsked: number;
  /** Who changed the note last when it was not the reader's own hand (`LastChangeLine`). */
  lastChange?: LastChange | null;
}
