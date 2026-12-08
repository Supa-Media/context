/**
 * The Projects page's Lanes (the plan, step 9, 2026-12-05): the tasks of a
 * project folder in one lane per owner, drawn by the Board's own column
 * (`FolderBoard`). Pure: no React, no storage.
 *
 * A lane is a column of the one band, so the Board draws it as it draws a
 * status column. Its value is the owner as the first card spells it ("" for
 * nobody), which is what a header drop writes (`dropPlans.ts`); its label is
 * the owner's display name, the page's own words for a person or a bot.
 */

import type { StatusBand } from "../statuses";
import type { FolderGroup, FolderItem } from "../model";
import { groupByOwner } from "../ownerGroups";
import { inPriorityOrder } from "./projectFilters";

/** The label of a lane nobody owns. */
export const NO_OWNER_LANE = "No owner";

/**
 * One band of lanes: a lane per first owner, biggest first and nobody's last (`groupByOwner`), each with its
 * cards in priority order. Nothing in, no lanes.
 */
export function laneBands(items: readonly FolderItem[], labelOf: (owner: string) => string, isDone?: (status: string) => boolean): StatusBand[] {
  const lanes = groupByOwner(items);
  if (lanes.length === 0) return [];
  const columns: FolderGroup[] = lanes.map((lane) => ({
    value: lane.owner ?? "",
    label: lane.owner === null ? NO_OWNER_LANE : labelOf(lane.owner),
    // Within a lane, cards go in priority order: P0 first, then no priority, then finished.
    items: inPriorityOrder(lane.items, isDone),
  }));
  // The band's group is "not started", so its lanes are drawn in the page's neutral tint, with no "choose a group" end.
  return [{ group: "not-started", label: "Lanes", columns }];
}
