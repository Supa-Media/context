/**
 * Which areas each position on the org chart is responsible for (Dev, 2026-12-24: "attach the different areas underneath
 * that role"). The gateway's chart already says it, read from each area's own `position:` line
 * (`positionsFromNotes.js`), as folder paths under the Areas folder; this joins those to the areas' own notes. Nothing is
 * guessed: an area whose note names no position on the chart is `unheld`, whoever its `owner:` line names. Pure.
 */
import { AREA_KEY, type AreaReader, type Seat } from "@context/organization/host/areas";
import type { ListNote } from "@context/organization/host/notes";
import { ABOUT_NOTE } from "@context/organization/host/places";
import type { Position } from "@context/organization/host/approvals";
import { orgTrees } from "./orgTree";

export interface AreasByPosition {
  /** Position id to its areas, an area before its sub-areas, by name. */
  readonly heldBy: ReadonlyMap<string, readonly Seat[]>;
  readonly unheld: readonly Seat[];
  /** The Areas folder's own path: its seat is the workspace's objective, not an area. */
  readonly root: string;
}

/**
 * Every area's note is looked at, wherever it sits. The Areas chart stops at a folder marked `area: false`
 * (`areaTree`), so an area below one is not on it; here a position would lose
 * what it is responsible for. A folder marked `area: false` is itself never an area on either chart.
 * `app` is the Areas app; with none there is nothing to place.
 */
export function areasByPosition(positions: readonly Position[], root: string, notes: readonly ListNote[], app: AreaReader | null): AreasByPosition {
  if (app === null) return { heldBy: new Map(), unheld: [], root };
  const { isArea, seatOf } = app;
  const holder = new Map<string, string>();
  for (const position of positions) for (const area of position.areas) if (!holder.has(area)) holder.set(area, position.id);
  const heldBy = new Map<string, Seat[]>();
  const unheld: Seat[] = [];
  const place = (seat: Seat, id: string | undefined) => {
    if (id === undefined) unheld.push(seat);
    else heldBy.set(id, [...(heldBy.get(id) ?? []), seat]);
  };
  // The Areas folder's own metric is the whole workspace's. It is the top position's, where the chart has just one.
  const whole = seatOf(root, root, notes);
  if (whole.metrics.length > 0) {
    const tops = orgTrees(positions);
    place(whole, holder.get("") ?? (tops.length === 1 ? tops[0]!.position.id : undefined));
  }
  const areas = notes
    .filter((note) => note.path.startsWith(`${root}/`) && note.path.endsWith(`/${ABOUT_NOTE}`) && note.path !== `${root}/${ABOUT_NOTE}`)
    .map((note) => ({ folder: note.path.slice(0, -ABOUT_NOTE.length - 1), said: String(note.properties[AREA_KEY] ?? "").trim().toLowerCase() }))
    // A note whose one seat line is its `position:` is an area the chart gives a position, though not one `isArea` knows.
    .filter(({ folder, said }) => isArea(folder, root, notes) || (said !== "false" && said !== "no" && holder.has(folder.slice(root.length + 1))))
    // By name at each level, an area before what is under it: compared a folder at a time, never as one string.
    .sort((a, b) => byFolder(a.folder.split("/"), b.folder.split("/")));
  for (const { folder } of areas) place(seatOf(folder, root, notes), holder.get(folder.slice(root.length + 1)));
  return { heldBy, unheld, root };
}

function byFolder(a: readonly string[], b: readonly string[]): number {
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    const order = a[at]!.localeCompare(b[at]!);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/** Every area on the chart, held or not. */
export function areasIn({ heldBy, unheld }: AreasByPosition): Seat[] {
  return [...[...heldBy.values()].flat(), ...unheld];
}
