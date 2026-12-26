/**
 * Whose a project is on the org chart (Seyi, 2026-12-26: "the project page will be filtered into teams, based on their
 * areas"; the chart has no teams, only who reports to whom). Pure: no React, no storage.
 *
 * - **Its lead** is who holds the area it serves: the highest folder on its `area:` path that a position holds, then up
 *   the chart to the last position before a person, or before the one position over everybody. The highest, not the
 *   nearest: the product area's projects are the product lead's, whoever looks after one corner of it.
 * - A project whose area nobody holds, or that names none, is its owner's lead's, then its assignee's. With neither on
 *   the chart it has no lead.
 * - A project's `area:` is written whole ("organization/areas/growth/SEO") or from the Areas folder ("growth/SEO").
 */

import { botKey } from "../../../faces/botIdentity";
import type { Position } from "../../../settings/organization/projectAuthority";
import { areaKey, projectAreaTag } from "../areas/areaProjects";
import { assigneeOf, ownersOf } from "../taskProps";
import type { ProjectRow } from "./projectFilters";

/** The workspace's chart as the Projects page needs it: its positions, and the folder their `areas` are under. */
export interface LeadChart {
  readonly positions: readonly Position[];
  readonly root: string;
}

/** The folders of a project's `area:` line from the Areas folder down, as written; none for a project that names no area. */
export function areaParts(item: Pick<ProjectRow, "properties">, root: string): string[] {
  const folder = projectAreaTag(item.properties, null)?.folder?.trim().replace(/^@+/, "").replace(/^\/+|\/+$/g, "") ?? "";
  const top = `${areaKey(root)}/`;
  return (folder.toLowerCase().startsWith(top) ? folder.slice(top.length) : folder).split("/").filter((part) => part !== "");
}

export interface ChartIndex {
  /** The position that holds the first of an area path's folders anybody holds. */
  holding(parts: readonly string[]): Position | null;
  /** The position a name in a project's front note holds; of several, the first one `prefer` likes. */
  heldBy(name: string, prefer?: (position: Position) => boolean): Position | null;
  /** A position and everyone over it, up to and with its lead: the lead first. */
  line(position: Position): Position[];
}

/** `namesOf`: every word a position's holder goes by in a front note (a bot's names, a person's handle). */
export function chartIndex({ positions }: LeadChart, namesOf: (position: Position) => readonly string[]): ChartIndex {
  const byId = new Map(positions.map((position) => [position.id, position]));
  const byArea = new Map<string, Position>();
  const byName = new Map<string, Position[]>();
  for (const position of positions) {
    for (const area of position.areas) if (area !== "" && !byArea.has(areaKey(area))) byArea.set(areaKey(area), position);
    for (const key of new Set(namesOf(position).map(botKey))) if (key !== "") byName.set(key, [...(byName.get(key) ?? []), position]);
  }
  const over = (position: Position) => (!position.parent || position.parent === position.id ? undefined : byId.get(position.parent));
  const tops = positions.filter((position) => over(position) === undefined);
  return {
    holding(parts) {
      for (let depth = 1; depth <= parts.length; depth += 1) {
        const holder = byArea.get(areaKey(parts.slice(0, depth).join("/")));
        if (holder !== undefined) return holder;
      }
      return null;
    },
    heldBy(name, prefer) {
      const held = byName.get(botKey(name)) ?? [];
      return (prefer === undefined ? undefined : held.find(prefer)) ?? held[0] ?? null;
    },
    line(position) {
      const line = [position];
      // A reporting loop ends at the first position met twice.
      for (let up = over(position); up !== undefined && !line.includes(up); up = over(up)) {
        if (up.kind === "human" || (tops.length === 1 && up === tops[0])) break;
        line.unshift(up);
      }
      return line;
    },
  };
}

/** The position a project's work is under, or null where nobody on the chart has it. */
export function leadOf(item: Pick<ProjectRow, "properties">, root: string, chart: ChartIndex): Position | null {
  const holder =
    chart.holding(areaParts(item, root)) ??
    [...ownersOf(item.properties), assigneeOf(item.properties)].flatMap((name) => (name === undefined ? [] : [chart.heldBy(name)])).find((position) => position !== null) ??
    null;
  return holder === null ? null : chart.line(holder)[0]!;
}
