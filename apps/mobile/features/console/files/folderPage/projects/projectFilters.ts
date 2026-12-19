/**
 * The Projects List's filter and grouping (the plan, 2026-12-05): which
 * projects show, how they are grouped under "Group: X", each project's health
 * word, and how long ago a day was. Pure: no React, no storage.
 *
 * - A filter narrows by owner, status and area. Inside one kind any value
 *   matches (or), across kinds all must (and). A project with no owner matches
 *   the owner value "" ("nobody").
 * - Grouping by priority (Dev, 2026-12-08: P0 to P4, replacing the rank) puts
 *   P0 first through P4, then the projects with no priority, then the finished
 *   ones, each group most recently updated first. The other groupings follow
 *   the order the rows came in, except owner, which is `groupByOwner`'s
 *   (nobody last).
 * - Health is read from the row, as the approved mock draws it (Dev2,
 *   2026-12-06): a status of "Stalled" is critical, a `risk:` line is a
 *   warning, 3 days or more without an update is "No update Nd", and
 *   anything else is "On track", which the row shows too.
 * - A project's short name is its `name:` line, else its folder's name in
 *   words ("tex-context-usage" is "Tex context usage"); the note's heading
 *   stays the panel's title.
 */

import type { PropertyValue } from "../../listBlock/model";
import { projectAreaTag } from "../areas/areaProjects";
import type { FolderItem } from "../model";
import { groupByOwner } from "../ownerGroups";
import { ownersOf, priorityOf, priorityWord, type Priority } from "../taskProps";
import { shortReason } from "./cardStatus";
import { prRefsOf } from "./prState";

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
/** A project not updated for this many days says "No update Nd". */
export const STALE_DAYS = 3;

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

export type ProjectGroupBy = "priority" | "status" | "owner" | "area";

/** The five priorities, P0 first: the groups "Group: Priority" draws, each a drop place even when empty. */
export const PRIORITY_GROUPS: readonly Priority[] = [0, 1, 2, 3, 4];
/** The group of projects with no priority, and the group of finished ones. */
export const NO_PRIORITY_GROUP = "none";
export const FINISHED_GROUP = "finished";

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

/** Most recently updated first, a project never updated last. */
function byUpdated(a: ProjectRow, b: ProjectRow): number {
  if (a.updatedAt === b.updatedAt) return 0;
  if (a.updatedAt === null) return 1;
  if (b.updatedAt === null) return -1;
  return b.updatedAt - a.updatedAt;
}

/** A priority group's key: "p0" to "p4". */
export function priorityKey(priority: Priority): string {
  return `p${priority}`;
}

/** The List's groups for `by`. By priority: P0 to P4, then no priority, then finished, each newest first. */
export function groupProjects<T extends ProjectRow>(items: readonly T[], by: ProjectGroupBy, isDone: (status: string) => boolean = () => false): ProjectGroup<T>[] {
  if (by === "priority") {
    // A finished project sits under Finished whatever its priority: nothing is urgent about work that is done.
    const finished = items.filter((item) => isDone(item.status)).sort(byUpdated);
    const open = items.filter((item) => !isDone(item.status));
    const groups: ProjectGroup<T>[] = PRIORITY_GROUPS.map((priority) => {
      const rows = open.filter((item) => priorityOf(item.properties) === priority).sort(byUpdated);
      return { key: priorityKey(priority), label: priorityWord(priority), count: rows.length, items: rows };
    }).filter((group) => group.count > 0);
    const none = open.filter((item) => priorityOf(item.properties) === null).sort(byUpdated);
    return [
      ...groups,
      ...(none.length > 0 ? [{ key: NO_PRIORITY_GROUP, label: "No priority", count: none.length, items: none }] : []),
      ...(finished.length > 0 ? [{ key: FINISHED_GROUP, label: "Finished", count: finished.length, items: finished }] : []),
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

/**
 * A project's health words, which always say why (the approved pages mock, 2026-12-09): no status, then blocked
 * (stalled, with its risk), then at risk (with the risk), then "No update Nd", else on track. A project is
 * made by its id, not its status, so one that has none (or lost it) is on the List saying so, for its owner to fix.
 */
export function healthOf(item: Pick<ProjectRow, "status" | "properties" | "updatedAt">, now: number): ProjectHealth {
  if (item.status.trim() === "") return { tone: "warn", label: "No status" };
  const risk = shortReason(said(item.properties.risk));
  if (lower(item.status) === "stalled") return { tone: "crit", label: `Blocked: ${risk === "" ? "no reason written" : risk}` };
  if (risk !== "") return { tone: "warn", label: `At risk: ${risk}` };
  const days = item.updatedAt === null ? 0 : daysBetween(item.updatedAt, now);
  if (days >= STALE_DAYS) return { tone: "warn", label: `No update ${days}d` };
  return { tone: "ok", label: "On track" };
}

/** Whole calendar days from `ms` to `now`; 0 for today or a time ahead. */
export function daysBetween(ms: number, now: number): number {
  return Math.max(0, Math.round((startOfDay(now) - startOfDay(ms)) / DAY));
}

/** The Updated column's word: "today", else "Nd" (the mock's "3d"). */
export function shortAgo(ms: number, now: number): string {
  const days = daysBetween(ms, now);
  return days === 0 ? "today" : `${days}d`;
}

/** Words a folder name keeps in capitals. */
const CAPITALS = new Set(["ai", "api", "ci", "cli", "csv", "mcp", "pr", "ui", "ux", "url", "ios"]);

/**
 * What the List calls a project: its `name:` line, else its folder's (or
 * file's) name in words, first letter up, short words like "ci" and words
 * with a digit in them ("v2l") in capitals. The heading is for the panel.
 */
export function projectName(item: Pick<ProjectRow, "path" | "properties">): string {
  const named = said(item.properties.name);
  if (named !== "") return named;
  const parts = item.path.split("/").filter((part) => part !== "");
  let last = parts[parts.length - 1] ?? "";
  if (/^(about|overview|readme|index)\.md$/i.test(last) && parts.length > 1) last = parts[parts.length - 2]!;
  const words = last
    .replace(/\.(page\.)?md$/i, "")
    .split(/[-_\s]+/)
    .filter((word) => word !== "")
    .map((word) => (CAPITALS.has(word.toLowerCase()) || (/\d/.test(word) && /[a-z]/i.test(word) && word.length <= 4) ? word.toUpperCase() : word.toLowerCase()));
  if (words.length === 0) return last;
  const first = words[0]!;
  words[0] = first.charAt(0).toUpperCase() + first.slice(1);
  return words.join(" ");
}

/**
 * The pull requests a project names in a `prs:` line ("#268, #279" or a list); [] for none. Read as the panel reads
 * it (`prRefsOf`), so the List's "N PRs" counts pull requests, never the digits of a time or a run id written beside them.
 */
export function prsOf(item: Pick<ProjectRow, "properties">): number[] {
  return [...new Set(prRefsOf(item.properties).map((ref) => ref.number))];
}

/**
 * The mail and chat threads a project names on its `threads:` line, the approved mock's "Mail and chat":
 * each entry as written ("Urkel · mock asked (t_1wie)", "t_1wie", or a mail note's path), with the
 * thread id it carries and the note it opens, where it names one.
 */
export interface ProjectThread {
  readonly words: string;
  readonly id: string | null;
  readonly path: string | null;
}

export function threadsOf(item: Pick<ProjectRow, "properties">): ProjectThread[] {
  const value = item.properties.threads;
  const entries = (Array.isArray(value) ? value.map(String) : typeof value === "string" ? value.split(",") : []).map((each) => each.trim()).filter((each) => each !== "");
  return entries.map((entry) => {
    const id = /\bt_[a-z0-9]{3,}\b/i.exec(entry)?.[0] ?? null;
    const path = /[^\s()]+\.md\b/.exec(entry)?.[0] ?? null;
    const words = entry.replace(/\s*\(t_[a-z0-9]+\)\s*$/i, "").trim();
    return { words: words === "" ? entry : words, id, path };
  });
}

/** The quick filters over the List, the mock's count chips. */
export type ProjectQuick = "active" | "progress" | "verifying" | "todo" | "attention" | "nopriority";

export const QUICKS: readonly ProjectQuick[] = ["active", "progress", "verifying", "todo", "attention", "nopriority"];

const QUICK_WORDS: Record<ProjectQuick, string> = {
  active: "active",
  progress: "in progress",
  verifying: "verifying",
  todo: "to do",
  attention: "need attention",
  nopriority: "no priority",
};

/** Human-readable status label for Priority-view rows ("verifying" -> "Verifying"). */
export function formatStatusLabel(status: string): string {
  const trimmed = status.trim();
  if (trimmed === "") return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** Whether a project falls under a quick filter. `isDone` says a finished status word. */
export function inQuick(item: ProjectRow, quick: ProjectQuick, now: number, isDone: (status: string) => boolean): boolean {
  if (isDone(item.status)) return false;
  if (quick === "active") return true;
  if (quick === "progress") return lower(item.status) === "in progress";
  if (quick === "verifying") return lower(item.status) === "verifying";
  if (quick === "todo") return ["to do", "todo", "not started"].includes(lower(item.status));
  if (quick === "attention") return healthOf(item, now).tone !== "ok";
  return priorityOf(item.properties) === null;
}

/** Each chip's count and words ("21 active"), in the mock's order. */
export function quickCounts(items: readonly ProjectRow[], now: number, isDone: (status: string) => boolean): { quick: ProjectQuick; count: number; label: string }[] {
  return QUICKS.map((quick) => {
    const count = items.filter((item) => inQuick(item, quick, now, isDone)).length;
    return { quick, count, label: `${count} ${QUICK_WORDS[quick]}` };
  });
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

/** Projects in priority order: P0 to P4, then no priority, then finished ones, each newest first. */
export function inPriorityOrder<T extends ProjectRow>(items: readonly T[], isDone?: (status: string) => boolean): T[] {
  return groupProjects(items, "priority", isDone).flatMap((group) => group.items);
}

/** The phone's fold of P2-P4 into one group: a phone names only P0 and P1 (the approved mock, 2026-12-09). */
export const OTHER_PRIORITY_GROUP = "other-priorities";

/** On a phone, P0 and P1 keep their heads and every later priority's rows sit under one "Other" head, empty heads dropped. */
export function foldLowPriorities<T>(groups: readonly ProjectGroup<T>[]): ProjectGroup<T>[] {
  const low = groups.filter((group) => /^p[2-4]$/.test(group.key));
  const rows = low.flatMap((group) => [...group.items]);
  const folded: ProjectGroup<T>[] = rows.length === 0 ? [] : [{ key: OTHER_PRIORITY_GROUP, label: "Other", count: rows.length, items: rows }];
  const at = groups.findIndex((group) => /^p[2-4]$/.test(group.key));
  const kept = groups.filter((group) => !/^p[2-4]$/.test(group.key));
  if (at < 0) return kept;
  const before = groups.slice(0, at).filter((group) => !/^p[2-4]$/.test(group.key)).length;
  return [...kept.slice(0, before), ...folded, ...kept.slice(before)];
}
