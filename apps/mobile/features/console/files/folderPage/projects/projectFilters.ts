/**
 * The Projects List's filter and grouping (the plan, 2026-12-05): which
 * projects show, how they are grouped under "Group: X", each project's health
 * word, and how long ago a day was. Pure: no React, no storage.
 *
 * - A filter narrows by owner, status and area. Inside one kind any value
 *   matches (or), across kinds all must (and). A project with no owner matches
 *   the owner value "" ("nobody").
 * - Grouping by rank puts the ranked projects first, by rank, then the ones
 *   that need a rank, newest first. The other groupings follow the order the
 *   rows came in, except owner, which is `groupByOwner`'s (nobody last).
 * - Health is read from the row: a status of "Stalled" is critical, a `risk:`
 *   line is a warning, and 14 days without an update is a quiet warning.
 */

import type { PropertyValue } from "../../listBlock/model";
import { projectAreaTag } from "../areas/areaProjects";
import type { FolderItem } from "../model";
import { groupByOwner } from "../ownerGroups";
import { ownersOf, rankOf } from "../taskProps";

/** What the List reads of a project row. */
export type ProjectRow = Pick<FolderItem, "path" | "label" | "status" | "properties" | "updatedAt">;

export interface ProjectFilter {
  readonly owner: readonly string[];
  readonly status: readonly string[];
  readonly area: readonly string[];
}

export const NO_FILTER: ProjectFilter = { owner: [], status: [], area: [] };

/** A project with no area of its own is "No area" for filtering and grouping. */
export const NO_AREA = "No area";

const DAY = 24 * 60 * 60 * 1000;
/** A project not updated for this many days is quiet. */
const QUIET_DAYS = 14;

const lower = (word: string) => word.trim().toLowerCase();

/** A front matter value as its words; "" for nothing. */
function said(value: PropertyValue | undefined): string {
  if (Array.isArray(value)) return value.join(" ").trim();
  return typeof value === "string" ? value.trim() : "";
}

/** The area a project serves, as the Projects page names it; "No area" when it serves none. */
export function areaLabelOf(item: Pick<ProjectRow, "properties">): string {
  return projectAreaTag(item.properties, null)?.label ?? NO_AREA;
}

/** The projects that match every kind of filter that has a value. */
export function filterProjects<T extends ProjectRow>(items: readonly T[], filter: ProjectFilter): T[] {
  const owners = filter.owner.map(lower);
  return items.filter((item) => {
    if (owners.length > 0) {
      const mine = ownersOf(item.properties).map(lower);
      const have = mine.length > 0 ? mine : [""];
      if (!have.some((owner) => owners.includes(owner))) return false;
    }
    if (filter.status.length > 0 && !filter.status.includes(item.status)) return false;
    if (filter.area.length > 0 && !filter.area.includes(areaLabelOf(item))) return false;
    return true;
  });
}

export type ProjectGroupBy = "rank" | "status" | "owner" | "area";

export interface ProjectGroup<T> {
  readonly key: string;
  readonly label: string;
  readonly count: number;
  readonly items: readonly T[];
}

/** Rows in the groups they fall in, first appearance first; a group with nothing in it is left out. */
function bucket<T>(items: readonly T[], keyOf: (item: T) => string, labelOf: (key: string) => string): ProjectGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups].map(([key, rows]) => ({ key, label: labelOf(key), count: rows.length, items: rows }));
}

/** The List's groups for `by`. Ranked projects first by rank, then the others newest first. */
export function groupProjects<T extends ProjectRow>(items: readonly T[], by: ProjectGroupBy, isDone: (status: string) => boolean = () => false): ProjectGroup<T>[] {
  if (by === "rank") {
    const ranked = items.filter((item) => rankOf(item.properties) !== null).sort((a, b) => (rankOf(a.properties) ?? 0) - (rankOf(b.properties) ?? 0));
    // Every active project gets a rank, so only an active one waits in "Needs a rank"; a finished one with none sits last.
    const byUpdated = (a: T, b: T) => {
      if (a.updatedAt === b.updatedAt) return 0;
      if (a.updatedAt === null) return 1;
      if (b.updatedAt === null) return -1;
      return b.updatedAt - a.updatedAt;
    };
    const finished = items.filter((item) => rankOf(item.properties) === null && isDone(item.status)).sort(byUpdated);
    const unranked = items
      .filter((item) => rankOf(item.properties) === null && !isDone(item.status))
      .sort((a, b) => {
        if (a.updatedAt === b.updatedAt) return 0;
        if (a.updatedAt === null) return 1;
        if (b.updatedAt === null) return -1;
        return b.updatedAt - a.updatedAt;
      });
    return [
      ...(ranked.length > 0 ? [{ key: "ranked", label: "Ranked", count: ranked.length, items: ranked }] : []),
      ...(unranked.length > 0 ? [{ key: "unranked", label: "Needs a rank", count: unranked.length, items: unranked }] : []),
      ...(finished.length > 0 ? [{ key: "finished", label: "Finished", count: finished.length, items: finished }] : []),
    ];
  }
  if (by === "owner") {
    return groupByOwner(items).map((group) => ({
      key: group.owner === null ? "" : group.owner.toLowerCase(),
      label: group.owner ?? "No owner",
      count: group.items.length,
      items: group.items,
    }));
  }
  if (by === "status") return bucket(items, (item) => item.status, (key) => (key === "" ? "No status" : key));
  return bucket(items, (item) => areaLabelOf(item), (key) => key);
}

export interface ProjectHealth {
  readonly tone: "ok" | "warn" | "crit";
  readonly label: string;
}

/** A project's health word: stalled, then at risk, then quiet, else on track. */
export function healthOf(item: Pick<ProjectRow, "status" | "properties" | "updatedAt">, now: number): ProjectHealth {
  if (lower(item.status) === "stalled") return { tone: "crit", label: "Stalled" };
  if (said(item.properties.risk) !== "") return { tone: "warn", label: "At risk" };
  if (item.updatedAt !== null && now - item.updatedAt >= QUIET_DAYS * DAY) return { tone: "warn", label: "Quiet" };
  return { tone: "ok", label: "On track" };
}

/** Local midnight of the day `ms` falls on. */
function startOfDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "today", "1 day ago", "N days ago", counted by calendar day; a time ahead is today. */
export function daysAgo(ms: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / DAY);
  if (days <= 0) return "today";
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

/** Projects in rank order: ranked by rank, then the ones that need a rank, newest first, then finished ones. */
export function inRankOrder<T extends ProjectRow>(items: readonly T[], isDone?: (status: string) => boolean): T[] {
  return groupProjects(items, "rank", isDone).flatMap((group) => group.items);
}
