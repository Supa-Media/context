/**
 * The Projects page's Leads and Areas (Seyi, 2026-12-26: "I want to be able to laser focus into just 1 lead or 1 area"):
 * the projects as a tree of leads and the positions under them, or of areas and their sub-areas. The page draws one
 * place in it at a time (`FocusPage.tsx`). Pure: no React, no storage.
 *
 * - **Leads** are positions, never names. Under a lead, a project is in the place of the position it is assigned to when
 *   that position reports to the lead; assigned to anybody else, it is the lead's own.
 * - **Areas** are the folders of its `area:` path that are areas, so a folder that only groups areas is no step of its own.
 * - The place with most projects is first. "No lead" and "No area" come last.
 */

import type { Position } from "../../../settings/organization/projectAuthority";
import { areaKey } from "../areas/areaProjects";
import type { FolderItem } from "../model";
import { assigneeOf, comparePriority, priorityOf, priorityWord } from "../taskProps";
import { projectName } from "./projectFilters";
import { areaParts, leadOf, type ChartIndex } from "./projectLeads";

export interface FocusPlace {
  /** A position's id, or an area's path from the Areas folder; `NOWHERE` for neither. */
  readonly id: string;
  readonly label: string;
  /** Who holds it; null for an area and for "No lead". */
  readonly position: Position | null;
  /** The places inside it, most projects first. */
  readonly inside: readonly FocusPlace[];
  /** Every project in it, inside ones included, most urgent first. */
  readonly items: readonly FolderItem[];
  /** Its projects in none of the places inside it. */
  readonly own: readonly FolderItem[];
}

export const NOWHERE = "none";

interface Draft {
  id: string;
  label: string;
  position: Position | null;
  inside: Map<string, Draft>;
  own: FolderItem[];
}

const draft = (id: string, label: string, position: Position | null = null): Draft => ({ id, label, position, inside: new Map(), own: [] });

/** P0 first and no priority last, then by name. */
const byUrgency = (a: FolderItem, b: FolderItem) =>
  comparePriority(priorityOf(a.properties), priorityOf(b.properties)) || projectName(a).localeCompare(projectName(b));

function placed(from: Draft): FocusPlace {
  const inside = [...from.inside.values()].map(placed).sort((a, b) => Number(a.id === NOWHERE) - Number(b.id === NOWHERE) || b.items.length - a.items.length || a.label.localeCompare(b.label));
  return {
    id: from.id,
    label: from.label,
    position: from.position,
    inside,
    items: [...from.own, ...inside.flatMap((place) => place.items)].sort(byUrgency),
    own: [...from.own].sort(byUrgency),
  };
}

/** Puts each project under the places `pathOf` names, outermost first. */
function tree(items: readonly FolderItem[], pathOf: (item: FolderItem) => readonly Omit<Draft, "inside" | "own">[]): readonly FocusPlace[] {
  const root = draft("", "");
  for (const item of items) {
    let at = root;
    for (const step of pathOf(item)) {
      let next = at.inside.get(step.id);
      if (next === undefined) at.inside.set(step.id, (next = draft(step.id, step.label, step.position)));
      at = next;
    }
    at.own.push(item);
  }
  return placed(root).inside;
}

export function leadPlaces(items: readonly FolderItem[], root: string, chart: ChartIndex, titleOf: (position: Position) => string): readonly FocusPlace[] {
  const step = (position: Position) => ({ id: position.id, label: titleOf(position), position });
  return tree(items, (item) => {
    const lead = leadOf(item, root, chart);
    if (lead === null) return [{ id: NOWHERE, label: "No lead", position: null }];
    const assignee = assigneeOf(item.properties);
    const theirs = (position: Position) => chart.line(position)[0] === lead;
    const seat = assignee === undefined ? null : chart.heldBy(assignee, theirs);
    return seat !== null && theirs(seat) ? chart.line(seat).map(step) : [step(lead)];
  });
}

/** `labelOf`: what an area is called, by its path from the Areas folder; null where that folder is not an area. */
export function areaPlaces(items: readonly FolderItem[], root: string, labelOf: (path: string) => string | null): readonly FocusPlace[] {
  return tree(items, (item) => {
    const parts = areaParts(item, root);
    const steps = parts.flatMap((_, at) => {
      const path = parts.slice(0, at + 1).join("/");
      const label = labelOf(path);
      return label === null ? [] : [{ id: areaKey(path), label, position: null }];
    });
    return steps.length === 0 ? [{ id: NOWHERE, label: "No area", position: null }] : steps;
  });
}

/** The places on the way to `at`, as far as it still leads: a lead who has left the chart is every lead again. */
export function placesAt(places: readonly FocusPlace[], at: readonly string[]): FocusPlace[] {
  const found: FocusPlace[] = [];
  let level = places;
  for (const id of at) {
    const next = level.find((place) => place.id === id);
    if (next === undefined) break;
    found.push(next);
    level = next.inside;
  }
  return found;
}

/** "5 P0, 10 P1", or "Nothing urgent". */
export function urgentWords(items: readonly FolderItem[]): string {
  const said = ([0, 1] as const).flatMap((priority) => {
    const count = items.filter((item) => priorityOf(item.properties) === priority).length;
    return count === 0 ? [] : [`${count} ${priorityWord(priority)}`];
  });
  return said.length === 0 ? "Nothing urgent" : said.join(", ");
}

export interface UrgencyGroup {
  readonly key: "p0" | "p1" | "later";
  readonly label: string;
  readonly items: readonly FolderItem[];
}

/** P0, P1 and everything later, without the ones that hold nothing. */
export function byUrgencyGroups(items: readonly FolderItem[]): UrgencyGroup[] {
  const at = (item: FolderItem) => priorityOf(item.properties);
  const groups: UrgencyGroup[] = [
    { key: "p0", label: "P0", items: items.filter((item) => at(item) === 0) },
    { key: "p1", label: "P1", items: items.filter((item) => at(item) === 1) },
    { key: "later", label: "Later", items: items.filter((item) => at(item) !== 0 && at(item) !== 1) },
  ];
  return groups.filter((group) => group.items.length > 0);
}

/** A position's title in sentence case ("Release & verification engineer"); a word written otherwise (CTO) or somebody's name keeps its capital. */
export function sentenceTitle(title: string, isName: (word: string) => boolean): string {
  return title
    .split(" ")
    .map((word, at) => (at > 0 && /^[A-Z][a-z]+$/.test(word) && !isName(word) ? word.toLowerCase() : word))
    .join(" ");
}
