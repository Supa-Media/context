/** The folder page's own rows and faces, supplied by the host for an app's views of the folder. */
import type { ReactNode } from "react";
import type { Face, FileEntry, OwnerWords } from "../index.js";

export function OwnerFace(props: { face: Face; size?: number }): ReactNode;

export function faceFor(page: { readonly faceOf?: (owner: string) => Face; readonly owners?: OwnerWords }, owner: string | undefined): Face;

/** The file list's own row, with what an app says in place of its name and at its end. */
export function FolderRow(props: {
  row: FileEntry;
  onSelect: (path: string) => void;
  title?: string;
  titleAfter?: ReactNode;
  trail?: ReactNode;
  lead?: ReactNode;
  glyph?: ReactNode;
  here?: boolean;
  nameWidth?: number;
  nameMinWidth?: number;
  nameLines?: 1 | 2;
  spoken?: string;
}): ReactNode;

/** The head over a group of rows, with its count; given `onDrop`, a card can be let go of on it. */
export function GroupHead(props: {
  label: string;
  count: number;
  caps?: boolean;
  tint?: string;
  rule?: string;
  noRule?: boolean;
  lead?: ReactNode;
  end?: ReactNode;
  onDrop?: (path: string) => void;
  testID?: string;
}): ReactNode;

/** Dragging rows with a pointer; nothing happens on a phone. Each answers the ref its view takes. */
export type DragRef = (node: unknown) => (() => void) | void;
export function useCardDrag(options: { path: string; enabled: boolean; onStart(): void; onEnd(): void }): DragRef;
export function useColumnDrop(options: { enabled: boolean; onOver(over: boolean): void; onDrop(path: string): void }): DragRef;
export function useRowDrop(options: { enabled: boolean; onOver(zone: "above" | "middle" | "below" | null): void; onDrop(zone: "above" | "middle" | "below"): void }): DragRef;

/** The lines a chart of boxes hangs from: a stem under the top box, then a row of columns that scrolls sideways. */
export function ChartRow(props: { children: ReactNode }): ReactNode;
export function ChartColumn(props: { at: number; of: number; children: ReactNode; testID?: string }): ReactNode;
/** A box stacked under another; `elbow` is how far down it the line meets it. */
export function ChartSub(props: { last: boolean; elbow?: number; children: ReactNode }): ReactNode;

/** A menu on a right-click. Return whether one opened, so the browser's own still shows where none did. Nothing on a phone. */
export function useRightClick(onMenu?: (at: { x: number; y: number }) => boolean): { ref?: (node: unknown) => void };
