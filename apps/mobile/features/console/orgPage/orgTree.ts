import { personWords } from "./people";
import { positionName, type Position } from "../settings/organization/projectAuthority";

/**
 * The org chart's shape, from the workspace's positions (`organization/positions/<slug>/about.md`, each with its permanent
 * `pos-N` ID, its holder and the position it reports to; the gateway's `organizationFiles` reads them).
 *
 * Each top position is one tree: its box, a column for each direct report, and everyone under a column's head stacked
 * beneath it (the Areas chart's shape, Dev 2026-12-24). A workspace with several top positions draws one tree for each.
 *
 * Kept pure so the drawing only draws: a position whose parent is missing is a top position, and a reporting loop
 * (the gateway already removes them; this is belt and braces) never draws anyone twice or hangs.
 */
export interface OrgNode {
  position: Position;
  /** Its direct reports, by name. */
  reports: OrgNode[];
}

const byName = (a: Position, b: Position) =>
  positionName(a).localeCompare(positionName(b)) || a.id.localeCompare(b.id);

export function orgTrees(positions: readonly Position[]): OrgNode[] {
  const ids = new Set(positions.map((position) => position.id));
  const reports = new Map<string, Position[]>();
  for (const position of positions) {
    const parent = position.parent;
    if (!parent || !ids.has(parent) || parent === position.id) continue;
    const list = reports.get(parent) ?? [];
    list.push(position);
    reports.set(parent, list);
  }
  for (const list of reports.values()) list.sort(byName);
  const placed = new Set<string>();
  const node = (position: Position): OrgNode => {
    placed.add(position.id);
    const under: OrgNode[] = [];
    for (const child of reports.get(position.id) ?? []) if (!placed.has(child.id)) under.push(node(child));
    return { position, reports: under };
  };
  const tops = positions.filter((p) => !p.parent || !ids.has(p.parent) || p.parent === p.id).sort(byName);
  const trees = tops.map(node);
  // Anyone left is caught in a loop with no top: each loop is drawn once, from its first position by name.
  for (const position of [...positions].sort(byName)) if (!placed.has(position.id)) trees.push(node(position));
  return trees;
}

/**
 * A seat's holder in words, or null when nobody holds it: a person by their `@handle` (`people`, account id to
 * handle; the note keeps the account id), a bot by its handle.
 */
export function holderOf(position: Position, people: ReadonlyMap<string, string> = new Map()): string | null {
  const actor = position.actor?.trim();
  if (!actor) return null;
  return position.kind === "human" ? personWords(actor, people) : actor;
}

/** What a screen reader hears for a seat. */
export function seatLabel(position: Position, people: ReadonlyMap<string, string> = new Map()): string {
  const holder = holderOf(position, people);
  return holder ? `${positionName(position)}, held by ${holder}` : `${positionName(position)}, vacant`;
}

/** How many seats the chart has, and how many nobody holds, for the page's one-line description. */
export function seatCounts(positions: readonly Position[]): { seats: number; vacant: number } {
  return { seats: positions.length, vacant: positions.filter((position) => holderOf(position) === null).length };
}
