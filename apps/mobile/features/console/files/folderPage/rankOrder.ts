/**
 * The List's order with the Projects redesign on (`projectsLook.ts`): ranked
 * projects (`priority: 3`, 1 = top) first, rank 1 first, and every other row
 * after them in the tree's own order. The Board already sorts this way
 * (`compareTasks`); the List draws the listing in the tree's order, so it
 * takes the ranks from the page (Grok Bot, checking it live as staff,
 * 2026-12-04: "List doesn't sort ranked projects first"). Pure.
 */

import type { PropertyValue } from "../listBlock/model";
import { rankOf } from "./taskProps";

/** Each ranked item's rank, by path. */
export function ranksOf(items: readonly { readonly path: string; readonly properties: Readonly<Record<string, PropertyValue>> }[]): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const item of items) {
    const rank = rankOf(item.properties);
    if (rank !== null) ranks.set(item.path, rank);
  }
  return ranks;
}

/** One string per set of ranks, so a page tells its listing only when they change. */
export function ranksKey(ranks: ReadonlyMap<string, number>): string {
  return [...ranks].map(([path, rank]) => `${rank}\u0000${path}`).sort().join("\u0001");
}

/** Ranked rows first, lowest rank first; the rest in the order given. The same array when nothing is ranked. */
export function orderByRank<T extends { readonly path: string }>(rows: readonly T[], ranks: ReadonlyMap<string, number> | null): readonly T[] {
  if (ranks === null || ranks.size === 0 || !rows.some((row) => ranks.has(row.path))) return rows;
  return rows
    .map((row, at) => ({ row, at, rank: ranks.get(row.path) ?? Infinity }))
    .sort((a, b) => (a.rank === b.rank ? a.at - b.at : a.rank - b.rank))
    .map(({ row }) => row);
}
