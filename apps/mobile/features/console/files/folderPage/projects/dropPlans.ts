/**
 * What a drop on the Projects List's groups, or the Board's and Lanes' columns, writes. Pure: no React, no storage.
 *
 * Grouped by priority (Dev, 2026-12-08: P0 to P4, replacing the rank), a drop anywhere in a group, on its head or on
 * one of its rows, gives the project that group's priority: there is no order inside a group to keep. "No priority"
 * clears it, and Finished is refused, since a project is finished by its status.
 *
 * Grouped by status, owner or area, a drop changes the field only on a group's head or into an empty group; on a row
 * of another group it is refused with a note saying how to move it instead. A drop inside the project's own group
 * changes nothing.
 *
 * Every change is handed back to the page's one write road as a `field` for `choose`, which says it with an Undo.
 */

import type { FolderItem } from "../model";
import { ownersOf, priorityOf } from "../taskProps";
import { areaLabelOf, FINISHED_GROUP, NO_PRIORITY_GROUP, priorityKey, type ProjectGroupBy } from "./projectFilters";

export const DROP_HEADER_NOTE = "Drop it on the group's header to move it";
/** The Board's words for the same refusal: its groups are columns. */
export const DROP_COLUMN_NOTE = "Drop it on the column's header to move it";
/** A drop on Finished: a project is finished by its status, never by its priority. */
export const DROP_FINISHED_NOTE = "A project is finished by its status: change its status to finish it";

export interface GroupDropInput {
  readonly by: ProjectGroupBy;
  /** Every project in the folder, the ones the filter hides included. */
  readonly items: readonly FolderItem[];
  /** The dragged row's listing path. */
  readonly dragged: string;
  /** The group key the drop lands in (`groupProjects`'s key: "p0" to "p4", "none" or "finished" for priority). */
  readonly group: string;
  readonly onHeader?: boolean;
  readonly groupEmpty?: boolean;
  /** The value a status, owner or area change writes: the group's status word, owner, or area folder; null to clear. */
  readonly write: string | null;
  /** The word a refusal uses for the group: "column" on the Board, where a group is a column. */
  readonly noteWord?: "group" | "column";
}

export type GroupDropPlan =
  /** A field change, through the page's own `choose` (which says it with an undo). */
  | { readonly kind: "field"; readonly key: "priority" | "status" | "owner" | "area"; readonly value: string | null; readonly item: FolderItem }
  /** Nothing to write; `note` is said on the page. */
  | { readonly kind: "refuse"; readonly note: string }
  | { readonly kind: "none" };

/** The grouping key a project falls in, as `groupProjects` makes it (priority key, status word, lowercase owner, area label). */
export function keyOf(item: FolderItem, by: ProjectGroupBy, isDone: (status: string) => boolean = () => false): string {
  if (by === "status") return item.status;
  if (by === "owner") return ownersOf(item.properties)[0]?.toLowerCase() ?? "";
  if (by === "area") return areaLabelOf(item);
  if (isDone(item.status)) return FINISHED_GROUP;
  const priority = priorityOf(item.properties);
  return priority === null ? NO_PRIORITY_GROUP : priorityKey(priority);
}

/** What a drop means and writes. Refusals are returned, not written: the page says them. */
export function planGroupDrop(drop: GroupDropInput, isDone?: (status: string) => boolean): GroupDropPlan {
  const dragged = drop.items.find((item) => item.path === drop.dragged);
  if (dragged === undefined) return { kind: "none" };

  if (drop.by === "priority") {
    if (drop.group === FINISHED_GROUP) return keyOf(dragged, "priority", isDone) === FINISHED_GROUP ? { kind: "none" } : { kind: "refuse", note: DROP_FINISHED_NOTE };
    const value = drop.group === NO_PRIORITY_GROUP ? null : /^p[0-4]$/.test(drop.group) ? drop.group : undefined;
    if (value === undefined) return { kind: "none" };
    const current = priorityOf(dragged.properties);
    if ((current === null ? null : priorityKey(current)) === value) return { kind: "none" };
    return { kind: "field", key: "priority", value, item: dragged };
  }

  if (drop.group.toLowerCase() === keyOf(dragged, drop.by).toLowerCase()) return { kind: "none" };
  if (drop.onHeader === true || drop.groupEmpty === true) return { kind: "field", key: drop.by, value: drop.write, item: dragged };
  return { kind: "refuse", note: drop.noteWord === "column" ? DROP_COLUMN_NOTE : DROP_HEADER_NOTE };
}

/** Where the page's writes and its toast go for a drop. */
export interface GroupDropRun {
  /** A field change: the page's `choose`. */
  readonly write: ((item: FolderItem, key: string, value: string | null) => void) | null;
  /** A toast with the words of a refusal. */
  readonly say: ((message: string) => void) | null;
}

/** Runs a planned drop: a field through `write`, a refusal as a toast. */
export function runGroupDrop(plan: GroupDropPlan, run: GroupDropRun): void {
  if (plan.kind === "field") run.write?.(plan.item, plan.key, plan.value);
  else if (plan.kind === "refuse") run.say?.(plan.note);
}

/**
 * A drop on a Board column's head or cards (or a Lanes lane's), as the page writes it: `by` is the status (the Board)
 * or the owner (Lanes).
 */
export function columnDropFor(by: "status" | "owner", items: readonly FolderItem[], run: GroupDropRun) {
  return (path: string, column: string, spot: { readonly before: string | null; readonly onHeader: boolean; readonly groupEmpty: boolean }): void =>
    runGroupDrop(
      planGroupDrop({
        by,
        items,
        dragged: path,
        group: column,
        onHeader: spot.onHeader,
        groupEmpty: spot.groupEmpty,
        write: column === "" ? null : column,
        noteWord: "column",
      }),
      run,
    );
}
