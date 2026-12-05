/**
 * The Projects page's owner grouping (Steve Jobs, 2026-12-04; `groupByOwner`).
 * Pure: no React, no storage. Kept for the Lanes view, which groups its bands
 * by owner; the Board's In progress column is no longer grouped by owner.
 *
 * - One group per first owner, biggest first, the cards' own order (ranked
 *   first) kept inside, and nobody's cards last.
 */

import type { PropertyValue } from "../listBlock/model";
import { ownersOf } from "./taskProps";

export interface OwnerGroup<T> {
  /** The first owner as the first card in the group spelled it; null for cards nobody owns. */
  readonly owner: string | null;
  readonly items: readonly T[];
}

/** One group per first owner (any case), biggest first, then by name; nobody's last. */
export function groupByOwner<T extends { readonly properties: Readonly<Record<string, PropertyValue>> }>(items: readonly T[]): OwnerGroup<T>[] {
  const groups = new Map<string, { owner: string | null; items: T[] }>();
  for (const item of items) {
    const owner = ownersOf(item.properties)[0] ?? null;
    const key = owner === null ? "" : owner.toLowerCase();
    const group = groups.get(key) ?? { owner, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => {
    if (a.owner === null || b.owner === null) return a.owner === null ? (b.owner === null ? 0 : 1) : -1;
    return b.items.length - a.items.length || a.owner.localeCompare(b.owner);
  });
}
