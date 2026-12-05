/**
 * What a drag on the Projects List means (the plan, 2026-12-05). Pure: no
 * React, no storage.
 *
 * - `renumber` works out where a dropped project lands among the ranked ones
 *   and the new rank of every project that moves, so the ranks always come
 *   out 1..N with no gaps. Only the projects whose rank changes are returned.
 * - `dropOutcome` says what a drop means. A rank changes inside the group the
 *   project is already in. A field (status, owner, area) changes only when the
 *   drop lands on a group's header or in an empty group. Dropping on a row of
 *   another group that has projects in it is refused, and the note says how
 *   to move it instead.
 * - `rankPlans` turns the changes into writes through `planSet`, so each one
 *   is an ordinary property change with an undo.
 */

import { planSet } from "../tasks/taskEdits";
import type { Planned } from "../tasks/taskWrites";
import type { FolderItem } from "../model";
import { rankOf } from "../taskProps";

/** What a rank change needs of a row: its listing path, the note it writes to, and its properties. */
export type RankRow = Pick<FolderItem, "path" | "target" | "creates" | "properties">;

/** A row whose rank changes, with the rank it had and the one it gets (null for none). */
export interface RankChange extends RankRow {
  readonly from: number | null;
  readonly to: number | null;
}

/** Ranked rows in rank order, ties in the order given. Unranked rows are left out. */
function rankedOrder(rows: readonly RankRow[]): RankRow[] {
  return rows
    .map((row, at) => ({ row, at, rank: rankOf(row.properties) }))
    .filter((each): each is { row: RankRow; at: number; rank: number } => each.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ row }) => row);
}

/**
 * The changes for dropping `movedPath` before `beforePath` (null: after the
 * last ranked row), or out of the ranks when `toUnranked`. A `beforePath`
 * that is the moved row itself keeps its place.
 */
export function renumber(rows: readonly RankRow[], movedPath: string, beforePath: string | null, toUnranked: boolean): RankChange[] {
  const moved = rows.find((row) => row.path === movedPath);
  if (moved === undefined) return [];
  const ordered = rankedOrder(rows);
  const rest = ordered.filter((row) => row.path !== movedPath);
  const finalOrder = [...rest];
  if (!toUnranked) {
    // A drop on itself keeps the rank it has; a drop on a row that is not ranked lands last, as a drop past the end does.
    const at = beforePath === movedPath ? ordered.findIndex((row) => row.path === movedPath) : beforePath === null ? -1 : rest.findIndex((row) => row.path === beforePath);
    finalOrder.splice(at < 0 ? rest.length : at, 0, moved);
  }
  const changes: RankChange[] = [];
  finalOrder.forEach((row, index) => {
    const from = rankOf(row.properties);
    const to = index + 1;
    if (from !== to) changes.push({ path: row.path, target: row.target, creates: row.creates, properties: row.properties, from, to });
  });
  if (toUnranked && rankOf(moved.properties) !== null) {
    changes.push({ path: moved.path, target: moved.target, creates: moved.creates, properties: moved.properties, from: rankOf(moved.properties), to: null });
  }
  return changes;
}

/** Where a drop lands, read from what was dragged and where it was let go. */
export interface DropInput {
  /** The grouping field the drop may change: `status`, `owner` or `area`. */
  readonly field: "status" | "owner" | "area";
  /** The dragged row's listing path, and the group key it is in now. */
  readonly dragged: { readonly path: string; readonly value: string };
  /** The group key the drop lands in. */
  readonly group: string;
  /** The row the drop lands before, or null for the group's header or its end. */
  readonly before: string | null;
  readonly onHeader: boolean;
  readonly groupEmpty: boolean;
}

export type DropOutcome =
  /** Re-rank inside the group: before `before`, or last when null. */
  | { readonly kind: "rank"; readonly before: string | null }
  /** Write the field to the group's value. */
  | { readonly kind: "field"; readonly field: DropInput["field"]; readonly value: string }
  /** Nothing changes; `note` says how to do it instead. */
  | { readonly kind: "refuse"; readonly note: string };

export const DROP_HEADER_NOTE = "Drop it on the group's header to move it";
/** The Board's words for the same refusal: its groups are columns. */
export const DROP_COLUMN_NOTE = "Drop it on the column's header to move it";

/**
 * A drop inside the dragged row's own group re-ranks it, even on the group's
 * header (where it then goes last). A drop into another group changes the
 * field only on its header or an empty group; on a row of a non-empty group
 * it is refused. A field change itself keeps the rank the row has.
 */
export function dropOutcome(drop: DropInput): DropOutcome {
  if (drop.group.toLowerCase() === drop.dragged.value.toLowerCase()) return { kind: "rank", before: drop.onHeader ? null : drop.before };
  if (drop.onHeader || drop.groupEmpty) return { kind: "field", field: drop.field, value: drop.group };
  return { kind: "refuse", note: DROP_HEADER_NOTE };
}

/** One planned write per changed rank: `priority` set to its new rank, or cleared. */
export function rankPlans(changes: readonly RankChange[]): Planned[] {
  return changes.map((change) => {
    const word = change.to === null ? "Cleared the rank of" : `Ranked ${change.to}`;
    return planSet(change, [["priority", change.to === null ? null : String(change.to)]], `${word} ${change.path}.`, `${change.path} already has that rank.`);
  });
}
