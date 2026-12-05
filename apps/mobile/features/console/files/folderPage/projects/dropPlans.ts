/**
 * What a drop on the Projects List's groups or rows writes (the plan, step 6,
 * 2026-12-05). Pure: no React, no storage.
 *
 * A rank drop (`rank` grouping, or a drop inside the dragged row's own group)
 * goes through `renumber` and `rankPlans`; a field drop (status, owner, area)
 * is handed back to the page's one write road as a `field` for `choose`.
 * `dropOutcome` (rankMoves.ts) decides which of the two a drop is.
 */

import type { Planned } from "../tasks/taskWrites";
import { wroteMessage } from "../tasks/taskEdits";
import type { FolderItem } from "../model";
import { ownersOf, rankOf } from "../taskProps";
import { areaLabelOf, type ProjectGroupBy } from "./projectFilters";
import { dropOutcome, DROP_COLUMN_NOTE, DROP_HEADER_NOTE, rankPlans, renumber, type RankStamp } from "./rankMoves";

export interface GroupDropInput {
  readonly by: ProjectGroupBy;
  /** Every project in the folder, the ones the filter hides included: ranks are the folder's. */
  readonly items: readonly FolderItem[];
  /** The dragged row's listing path. */
  readonly dragged: string;
  /** The group key the drop lands in (`groupProjects`'s key; "ranked" or "unranked" for rank). */
  readonly group: string;
  /** The row the drop lands before, or null for the group's header or its end. */
  readonly before: string | null;
  readonly onHeader?: boolean;
  readonly groupEmpty?: boolean;
  /** The value a field change writes: the group's status word, owner, or area folder; null to clear. */
  readonly write: string | null;
  /** The word a refusal uses for the group: "column" on the Board, where a group is a column. */
  readonly noteWord?: "group" | "column";
  /** Who ranks and when, stamped on every rank change a drop makes (`rankMoves.ts`). */
  readonly stamp: RankStamp;
}

export type GroupDropPlan =
  /** Rank changes, sent as one change with one undo. `message` is the toast's words. */
  | { readonly kind: "write"; readonly planned: readonly Planned[]; readonly message: (count: number) => string }
  /** A field change, through the page's own `choose` (which says it with an undo). */
  | { readonly kind: "field"; readonly key: "status" | "owner" | "area"; readonly value: string | null; readonly item: FolderItem }
  /** Nothing to write; `note` is said on the page. */
  | { readonly kind: "refuse"; readonly note: string }
  | { readonly kind: "none" };

/** The grouping key a project falls in, as `groupProjects` makes it (status word, lowercase owner, area label). */
export function keyOf(item: FolderItem, by: ProjectGroupBy): string {
  if (by === "status") return item.status;
  if (by === "owner") return ownersOf(item.properties)[0]?.toLowerCase() ?? "";
  if (by === "area") return areaLabelOf(item);
  return rankOf(item.properties) === null ? "unranked" : "ranked";
}

function writesFor(dragged: FolderItem, changes: ReturnType<typeof renumber>, stamp: RankStamp): GroupDropPlan {
  if (changes.length === 0) return { kind: "none" };
  const own = changes.find((change) => change.path === dragged.path);
  const others = changes.length - (own === undefined ? 0 : 1);
  const to = own === undefined ? rankOf(dragged.properties) : own.to;
  const extra = others > 0 ? `${others} other${others === 1 ? "" : "s"} renumbered` : undefined;
  return {
    kind: "write",
    planned: rankPlans(changes, stamp),
    message: () => wroteMessage(dragged.target, [["priority", to === null ? null : String(to)]], extra),
  };
}

/** What a drop means and writes. Refusals are returned, not written: the page says them. */
export function planGroupDrop(drop: GroupDropInput): GroupDropPlan {
  const dragged = drop.items.find((item) => item.path === drop.dragged);
  if (dragged === undefined) return { kind: "none" };
  const onHeader = drop.onHeader === true;
  const groupEmpty = drop.groupEmpty === true;

  if (drop.by === "rank") {
    // Unranked is a group, so a drop there takes the rank away; a drop on Ranked puts it in the order.
    if (drop.group === "unranked") {
      if (rankOf(dragged.properties) === null) return { kind: "none" };
      return writesFor(dragged, renumber(drop.items, drop.dragged, null, true), drop.stamp);
    }
    return writesFor(dragged, renumber(drop.items, drop.dragged, onHeader || groupEmpty ? null : drop.before, false), drop.stamp);
  }

  const outcome = dropOutcome({
    field: drop.by,
    dragged: { path: drop.dragged, value: keyOf(dragged, drop.by) },
    group: drop.group,
    before: drop.before,
    onHeader,
    groupEmpty,
  });
  if (outcome.kind === "rank") return writesFor(dragged, renumber(drop.items, drop.dragged, outcome.before, false), drop.stamp);
  if (outcome.kind === "refuse") return { kind: "refuse", note: drop.noteWord === "column" ? DROP_COLUMN_NOTE : DROP_HEADER_NOTE };
  return { kind: "field", key: outcome.field, value: drop.write, item: dragged };
}

/** Where the page's writes and its toast go for a drop: the same three the List uses. */
export interface GroupDropRun {
  readonly performMany: ((planned: readonly Planned[], message: (count: number) => string) => Promise<string | null>) | null;
  /** A field change: the page's `choose`. */
  readonly write: ((item: FolderItem, key: string, value: string | null) => void) | null;
  /** A toast with the words of a refusal. */
  readonly say: ((message: string) => void) | null;
}

/** Runs a planned drop: rank writes as one change, a field through `write`, a refusal as a toast. */
export function runGroupDrop(plan: GroupDropPlan, run: GroupDropRun): void {
  if (plan.kind === "write") void run.performMany?.(plan.planned, plan.message);
  else if (plan.kind === "field") run.write?.(plan.item, plan.key, plan.value);
  else if (plan.kind === "refuse") run.say?.(plan.note);
}

/**
 * A drop on a Board column's head or cards (or a Lanes lane's), as the page writes it: `by` is the status (the Board)
 * or the owner (Lanes), and `items` every project the drop may rank among.
 */
export function columnDropFor(by: "status" | "owner", items: readonly FolderItem[], run: GroupDropRun, stamp: RankStamp) {
  return (path: string, column: string, spot: { readonly before: string | null; readonly onHeader: boolean; readonly groupEmpty: boolean }): void =>
    runGroupDrop(
      planGroupDrop({
        by,
        items,
        dragged: path,
        group: column,
        before: spot.before,
        onHeader: spot.onHeader,
        groupEmpty: spot.groupEmpty,
        write: column === "" ? null : column,
        noteWord: "column",
        stamp,
      }),
      run,
    );
}
