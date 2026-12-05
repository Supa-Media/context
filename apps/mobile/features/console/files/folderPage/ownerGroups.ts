/**
 * Two reads the Projects page redesign's follow-up makes (Steve Jobs,
 * 2026-12-04, in @supa projects/projects-page-redesign/about.md). Pure: no
 * React, no storage.
 *
 * - The count strip's Done pill counts only projects finished in the last
 *   seven days, "so the strip shows things moving and not an archive". A
 *   project's finished day is its `finished:` date, else its `updated:` date,
 *   else its newest save.
 * - The Board's In progress column groups its cards by owner, "since 30 of
 *   33 in one column tells you nothing": one group per first owner, biggest
 *   first, the cards' own order (ranked first) kept inside, and nobody's
 *   cards last.
 */

import type { PropertyValue } from "../listBlock/model";
import { ownersOf } from "./taskProps";

/** How far back the Done pill counts. */
export const RECENT_DAYS = 7;

const DAY = 24 * 60 * 60 * 1000;

type Dated = { readonly properties: Readonly<Record<string, PropertyValue>>; readonly updatedAt: number | null };

/** A `YYYY-MM-DD` front matter value as local midnight; null for anything else. */
function dayOf(value: PropertyValue | undefined): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof raw === "string" ? raw.trim() : "");
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date.getTime();
}

/** When a finished project finished, as best the page knows; null when nothing says. */
export function finishedAt(item: Dated): number | null {
  return dayOf(item.properties.finished) ?? dayOf(item.properties.updated) ?? item.updatedAt;
}

/** The items that finished in the last `RECENT_DAYS` days, counting today as one of them. */
export function finishedWithin<T extends Dated>(items: readonly T[], now: number): T[] {
  const today = new Date(now);
  const since = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - (RECENT_DAYS - 1) * DAY;
  return items.filter((item) => {
    const at = finishedAt(item);
    return at !== null && at >= since;
  });
}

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
