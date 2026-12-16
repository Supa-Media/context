import { personWords } from "./people";
import { positionName, type Position } from "../settings/organization/projectAuthority";

/**
 * The org chart's shape, from the workspace's positions (`organization/positions/<slug>/about.md`, each with its permanent
 * `pos-N` ID, its holder and the position it reports to; the gateway's `organizationFiles` reads them).
 *
 * Drawn as the Supa HQ mockup's Org chart tab draws it (Dev2, 2026-12-16): each top position is one box, its direct
 * reports are one column each, and everyone under a column's head stacks beneath it, indented by depth. A
 * workspace with several top positions draws one such block per top position.
 *
 * Kept pure so the drawing only draws: a position whose parent is missing is a top position, and a reporting loop
 * (the gateway already removes them; this is belt and braces) never draws anyone twice or hangs.
 */
export interface Seat {
  position: Position;
  /** Under a column's head: 0 is the head, 1 its direct report, and so on. */
  depth: number;
}

export interface OrgColumn {
  head: Position;
  /** Everyone under the head, in reading order, each with its depth below the head. */
  below: Seat[];
}

export interface OrgBlock {
  top: Position;
  columns: OrgColumn[];
}

const byName = (a: Position, b: Position) =>
  positionName(a).localeCompare(positionName(b)) || a.id.localeCompare(b.id);

export function orgBlocks(positions: readonly Position[]): OrgBlock[] {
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
  const under = (id: string, depth: number, into: Seat[]) => {
    for (const child of reports.get(id) ?? []) {
      if (placed.has(child.id)) continue;
      placed.add(child.id);
      into.push({ position: child, depth });
      under(child.id, depth + 1, into);
    }
  };
  const block = (top: Position): OrgBlock => {
    placed.add(top.id);
    const columns: OrgColumn[] = [];
    for (const head of reports.get(top.id) ?? []) {
      if (placed.has(head.id)) continue;
      placed.add(head.id);
      const below: Seat[] = [];
      under(head.id, 1, below);
      columns.push({ head, below });
    }
    return { top, columns };
  };
  const tops = positions.filter((p) => !p.parent || !ids.has(p.parent) || p.parent === p.id).sort(byName);
  const blocks = tops.map(block);
  // Anyone left is caught in a loop with no top: each loop is drawn once, from its first position by name.
  for (const position of [...positions].sort(byName)) if (!placed.has(position.id)) blocks.push(block(position));
  return blocks;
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
