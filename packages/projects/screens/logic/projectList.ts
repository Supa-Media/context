/** The Projects List's widths, columns, groups, order and the words of a row's step. Pure: no React, no storage. */

import { areaTag, assigneeOf, ownersOf, priorityWord, type FolderItem } from "@context/sdk/folder";
import type { Column, Sorted } from "@context/sdk/screens";
import { currentSteps, parseLifecycle, projectPause, trackLabel } from "./lifecycle";
import {
  foldLowPriorities,
  groupProjects,
  healthOf,
  NO_AREA,
  PRIORITY_GROUPS,
  priorityKey,
  projectName,
  type ProjectGroup,
  type ProjectGroupBy,
} from "./projectFilters";

/** Under this many pixels a page is narrow: a phone's List, and a row's panel opens in place of it. */
export const NARROW_BELOW = 880;
/**
 * The List draws by its own width, not the page's (Dev2, 2026-12-07: with the panel open in a laptop window the
 * names were squeezed to nothing and "12 PRs" ran past the panel's rule): from `WIDE_FROM` the mock's full table,
 * from `MID_FROM` a row of priority, name, health words and the owner's and assignee's faces, and under it the phone's row.
 */
export const WIDE_FROM = 760;
export const MID_FROM = 520;
/** How much the List has room for. */
export type ListDensity = "wide" | "mid" | "narrow";

export function densityOf(width: number): ListDensity {
  return width >= WIDE_FROM ? "wide" : width >= MID_FROM ? "mid" : "narrow";
}
/** A name's width at its widest; longer names wrap or are cut. */
export const NAME_WIDTH = 360;
/** The widest a row's status word is drawn. */
export const STATUS_MAX = 160;
/** A wide page's List keeps this much: its priority and name, and the columns after it. */
export const RANKED_WIDTH = NAME_WIDTH + 620;
/** The panel beside the ranked List: the mock's narrow detail column, so the table keeps its columns. */
export const RANKED_PANEL_WIDTH = 380;

/**
 * The table's columns after the name: health, owner, assignee, links. Assignee took the place of the mock's Updated
 * (Dev2, 2026-12-26).
 */
export const COLUMNS = { health: 176, owner: 124, assignee: 124, links: 56 } as const;
/** The same columns, named over the table; pressed, each sorts inside its groups. */
export const RANKED_COLUMNS: readonly Column[] = [
  { label: "Name", sortKey: "name" },
  { label: "Health", width: COLUMNS.health, sortKey: "health", hint: "From its updated date and status" },
  { label: "Owner", width: COLUMNS.owner, sortKey: "owner" },
  { label: "Assignee", width: COLUMNS.assignee, sortKey: "assignee" },
  { label: "Links", width: COLUMNS.links, align: "right" },
];
/** Beside a panel: the widest the health words grow (the table's column), and the narrowest a name is squeezed to make room for them. */
export const MID_HEALTH_MAX = COLUMNS.health;
export const MID_NAME_MIN = 120;
/**
 * The List's groups: the projects `visible` holds, and an empty group for each status or priority with none, so there is
 * a head to drop on. A filter hides the empty ones, and a quick count hides the empty priorities. A phone (`fold`) names P0 and P1 only and puts later
 * priorities under one "Other" head (the approved mock, 2026-12-09).
 */
export function listGroups({
  visible,
  by,
  isDone,
  filtering,
  counting,
  statusWords = [],
  fold,
}: {
  visible: readonly FolderItem[];
  by: ProjectGroupBy;
  isDone: (status: string) => boolean;
  /** Whether an owner, status or area is picked. */
  filtering: boolean;
  /** Whether a quick count other than all the active ones is picked. */
  counting: boolean;
  statusWords?: readonly string[] | undefined;
  fold: boolean;
}): readonly ProjectGroup<FolderItem>[] {
  const found = groupProjects(visible, by, isDone);
  const empty = (key: string, label = key): ProjectGroup<FolderItem> => ({ key, label, count: 0, items: [] });
  const held = new Map(found.map((group) => [group.key, group]));
  if (by === "status" && !filtering) return [...found, ...statusWords.filter((word) => !held.has(word)).map((word) => empty(word))];
  if (by !== "priority") return found;
  const priorities = PRIORITY_GROUPS.map((priority) => held.get(priorityKey(priority)) ?? empty(priorityKey(priority), priorityWord(priority)));
  const all = !filtering && !counting ? [...priorities, ...found.filter((group) => !/^p[0-4]$/.test(group.key))] : found;
  return fold ? foldLowPriorities(all) : all;
}

const HEALTH_ORDER = { crit: 0, warn: 1, ok: 2 } as const;

/** A group's projects by the column that was pressed; without one, in the list's own order. A project with nothing in that column comes last. */
export function sortedItems(items: readonly FolderItem[], sorted: Sorted | null, now: number): readonly FolderItem[] {
  if (sorted === null) return items;
  const of = (item: FolderItem): string | number | null =>
    sorted.key === "name"
      ? projectName(item).toLowerCase()
      : sorted.key === "owner"
        ? (ownersOf(item.properties)[0]?.toLowerCase() ?? null)
        : sorted.key === "assignee"
          ? (assigneeOf(item.properties)?.toLowerCase() ?? null)
          : HEALTH_ORDER[healthOf(item, now).tone];
  const way = sorted.dir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const x = of(a);
    const y = of(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return way * (typeof x === "string" && typeof y === "string" ? x.localeCompare(y) : Number(x) - Number(y));
  });
}

/** The write a field change makes for a group: its status word, its owner, or its area folder; null to clear. */
export function writeOf(group: ProjectGroup<FolderItem>, by: ProjectGroupBy): string | null {
  if (by === "priority") return group.key === "none" ? null : group.key;
  if (by === "status") return group.key === "" ? null : group.key;
  if (by === "owner") return group.key === "" ? null : group.label;
  if (group.label === NO_AREA) return null;
  return areaTag(group.items[0]?.properties ?? {}, null)?.folder ?? null;
}

/**
 * The words for a project's row, from its own lifecycle.csv's text: the open step as the panel's step track says it
 * ("Write the brief: waiting on Lin and Grace"), side-by-side steps joined with "+", and the strongest mark among
 * them. Null when there is nothing to say.
 */
export function rowStepOf(text: string | null, status = ""): { kind: "blocked" | "waiting" | "moving"; words: string } | null {
  const paused = projectPause(status);
  if (paused !== null) return { kind: "waiting", words: `Project ${paused}` };
  if (text === null) return null;
  const open = currentSteps(parseLifecycle(text));
  if (open.length === 0) return null;
  const labels = open.map(trackLabel);
  const kind = labels.some((label) => label.tone === "blocked") ? "blocked" : labels.some((label) => label.tone === "waiting") ? "waiting" : "moving";
  return { kind, words: labels.map((label) => label.words).join(" + ") };
}
