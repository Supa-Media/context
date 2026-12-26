/**
 * The Projects List's "Lead" menu (Seyi, 2026-12-26: "the project page will be filtered into teams, based on their
 * areas"; the org chart has no teams, only who reports to whom). A lead's projects are those in the areas their position
 * is responsible for, and in the areas of everyone under them. Pure: no React, no storage.
 *
 * - An area is the nearest one up its folder path that a position holds, so a sub-area no note gives a position counts
 *   for its parent's holder. The Areas folder itself is the whole workspace, never an area a project falls back to.
 * - A project's `area:` is written whole ("organization/areas/growth/SEO") or from the Areas folder ("growth/SEO").
 * - One lead can hold several positions; they are one row. The position at the top of the whole chart is left out:
 *   everything is under it, which is what "Everyone" says.
 */

import { orgTrees, type OrgNode } from "../../../orgPage/orgTree";
import type { Position } from "../../../settings/organization/projectAuthority";
import { areaKey, projectAreaTag } from "../areas/areaProjects";
import type { ProjectRow } from "./projectFilters";

/** The workspace's chart as the menu needs it: its positions, and the folder their `areas` are under. */
export interface LeadChart {
  readonly positions: readonly Position[];
  readonly root: string;
}

export interface ProjectLead {
  /** Who holds the position (its `actor`), or the position's own id while it is vacant: what the choice is remembered by. */
  readonly key: string;
  /** One of the positions they hold, which names them. */
  readonly position: Position;
  /** The paths of their projects. */
  readonly projects: ReadonlySet<string>;
}

/** The id of the position responsible for a project's area, or null where nobody on the chart is. */
function holderFor(item: Pick<ProjectRow, "properties">, root: string, holders: ReadonlyMap<string, string>): string | null {
  const folder = projectAreaTag(item.properties, null)?.folder;
  if (folder === undefined || folder === null) return null;
  const said = areaKey(folder);
  const top = `${areaKey(root)}/`;
  let area = said.startsWith(top) ? said.slice(top.length) : said;
  while (area !== "") {
    const holder = holders.get(area);
    if (holder !== undefined) return holder;
    area = area.includes("/") ? area.slice(0, area.lastIndexOf("/")) : "";
  }
  return null;
}

/** Everyone with a project of `items` in their areas or their reports', in the chart's order. */
export function projectLeads(items: readonly Pick<ProjectRow, "path" | "properties">[], { positions, root }: LeadChart): ProjectLead[] {
  const holders = new Map<string, string>();
  for (const position of positions) for (const area of position.areas) if (area !== "" && !holders.has(areaKey(area))) holders.set(areaKey(area), position.id);
  const held = new Map<string, string[]>();
  for (const item of items) {
    const holder = holderFor(item, root, holders);
    if (holder !== null) held.set(holder, [...(held.get(holder) ?? []), item.path]);
  }
  const trees = orgTrees(positions);
  const leads = new Map<string, { key: string; position: Position; projects: Set<string> }>();
  const walk = (node: OrgNode, whole: boolean): string[] => {
    const key = node.position.actor?.trim() || node.position.id;
    // Placed before its reports, so the menu reads down the chart; one with no projects is dropped below.
    if (!whole && !leads.has(key)) leads.set(key, { key, position: node.position, projects: new Set() });
    const projects = [...(held.get(node.position.id) ?? []), ...node.reports.flatMap((report) => walk(report, false))];
    if (!whole) for (const path of projects) leads.get(key)!.projects.add(path);
    return projects;
  };
  for (const tree of trees) walk(tree, trees.length === 1);
  return [...leads.values()].filter((lead) => lead.projects.size > 0);
}
