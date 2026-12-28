import type { TreeRow } from "./tree";
import type { DropZone } from "./treeDrop";

/** What a drag does to the rows it passes: how far each has moved, and which are in the air. */
export interface TreeRoom {
  /** Row keys to how many rows down (or up, below zero) each has moved. */
  readonly moved: ReadonlyMap<string, number>;
  /** The dragged rows: faint where they were, or gone from there once the others have closed over their place. */
  readonly held: ReadonlySet<string>;
}

const NONE: TreeRoom = { moved: new Map(), held: new Set() };

/**
 * The rows make room for a dragged one (UI guide, section 6): those between
 * where it was and where it would land close up behind it and open a gap in
 * front, exactly its height, an open folder's children counted with it. So
 * the list is as long as it was, and nothing else moves.
 *
 * Only a drop between rows makes room. Into a folder, the folder is washed.
 */
export function roomFor(
  rows: readonly TreeRow[],
  carried: readonly string[],
  drop: { path: string; zone: DropZone } | null,
): TreeRoom {
  if (carried.length === 0) return NONE;
  const inside = (row: TreeRow, folder: string) => row.path === folder || row.path.startsWith(`${folder}/`);
  const held = new Set(rows.filter((row) => carried.some((path) => inside(row, path))).map((row) => row.key));
  const moved = new Map<string, number>();
  if (carried.length !== 1 || drop === null || drop.zone === "into" || held.size === 0) return { moved, held };
  const first = rows.findIndex((row) => held.has(row.key));
  const target = rows.findIndex((row) => row.path === drop.path);
  if (target < 0 || held.has(rows[target]!.key)) return { moved, held };
  const lands = drop.zone === "above" ? target : target + 1;
  rows.forEach((row, at) => {
    if (held.has(row.key)) return;
    if (at >= lands && at < first) moved.set(row.key, held.size);
    if (at > first && at < lands) moved.set(row.key, -held.size);
  });
  return { moved, held };
}
