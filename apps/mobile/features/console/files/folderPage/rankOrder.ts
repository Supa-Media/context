/**
 * The List's order with the Projects redesign on (`projectsLook.ts`): projects
 * with a priority (`priority: p0` to `p4`; Dev, 2026-12-08) first, P0 first,
 * and every other row after them in the tree's own order. The Board already
 * sorts this way (`compareTasks`); the List draws the listing in the tree's
 * order, so it takes the priorities from the page (Grok Bot, checking it live
 * as staff, 2026-12-04: "List doesn't sort ranked projects first"). Pure.
 */

import type { PropertyValue } from "../listBlock/model";
import { priorityOf } from "./taskProps";

/** Each item's priority (0 for P0 to 4 for P4), by path; an item with none is left out. */
export function ranksOf(items: readonly { readonly path: string; readonly properties: Readonly<Record<string, PropertyValue>> }[]): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const item of items) {
    const rank = priorityOf(item.properties);
    if (rank !== null) ranks.set(item.path, rank);
  }
  return ranks;
}

/** One string per set of ranks, so a page tells its listing only when they change. */
export function ranksKey(ranks: ReadonlyMap<string, number>): string {
  return [...ranks].map(([path, rank]) => `${rank}\u0000${path}`).sort().join("\u0001");
}

/** Rows with a priority first, P0 first; the rest in the order given. The same array when none has one. */
export function orderByRank<T extends { readonly path: string }>(rows: readonly T[], ranks: ReadonlyMap<string, number> | null): readonly T[] {
  if (ranks === null || ranks.size === 0 || !rows.some((row) => ranks.has(row.path))) return rows;
  return rows
    .map((row, at) => ({ row, at, rank: ranks.get(row.path) ?? Infinity }))
    .sort((a, b) => (a.rank === b.rank ? a.at - b.at : a.rank - b.rank))
    .map(({ row }) => row);
}
