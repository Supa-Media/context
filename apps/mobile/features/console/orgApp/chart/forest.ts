/** Who is drawn under whom, before anything has a place: a card for each position, and one line for those with no area. Pure. */
import { inOrder, type OrgModel, type OrgSeat } from "../model";

export type ChartCard =
  | { readonly kind: "seat"; readonly id: string; readonly seat: OrgSeat; /** How many report to it. */ readonly team: number; readonly folded: boolean }
  /** The positions under `id` that run no area, and lead nobody who does. */
  | { readonly kind: "rest"; readonly id: string; readonly seats: readonly OrgSeat[]; readonly open: boolean }
  /** The areas nobody runs. */
  | { readonly kind: "loose" };

export interface Branch {
  readonly card: ChartCard;
  readonly kids: readonly Branch[];
}

export interface ForestInput {
  readonly model: OrgModel;
  /** The position whose team is drawn. */
  readonly team: string | null;
  /** The whole company: whatever hangs from nobody is drawn too. */
  readonly everyone: boolean;
  readonly folded: ReadonlySet<string>;
  readonly rest: ReadonlySet<string>;
  /** Fold the positions with no area together. */
  readonly foldRest: boolean;
}

export const cardKey = (card: ChartCard): string => (card.kind === "loose" ? "loose" : `${card.kind}:${card.id}`);

export function forestOf({ model, team, everyone, folded, rest, foldRest }: ForestInput): Branch[] {
  const below = new Map<string | null, OrgSeat[]>();
  for (const seat of model.seats) below.set(seat.parent, [...(below.get(seat.parent) ?? []), seat]);
  for (const [id, seats] of below) below.set(id, inOrder(seats, (seat) => seat.title));
  const under = (id: string) => below.get(id) ?? [];
  const holds = new Set(model.areas.map((area) => area.seat));

  // Positions that report in a ring would be walked for ever: each is met once, here and below.
  const known = new Map<string, boolean>();
  const runsAny = (id: string): boolean => {
    const was = known.get(id);
    if (was !== undefined) return was;
    known.set(id, false);
    const runs = holds.has(id) || under(id).map((seat) => runsAny(seat.id)).includes(true);
    known.set(id, runs);
    return runs;
  };
  const met = new Set<string>();
  const skip = (seat: OrgSeat): void => {
    if (met.has(seat.id)) return;
    met.add(seat.id);
    under(seat.id).forEach(skip);
  };
  const branch = (seat: OrgSeat, root: boolean): Branch => {
    met.add(seat.id);
    const all = under(seat.id).filter((each) => !met.has(each.id));
    const shut = !root && folded.has(seat.id);
    const card: ChartCard = { kind: "seat", id: seat.id, seat, team: all.length, folded: shut };
    if (shut) return all.forEach(skip), { card, kids: [] };
    const quiet = foldRest ? all.filter((each) => !runsAny(each.id)) : [];
    const open = rest.has(seat.id);
    if (!open) quiet.forEach(skip);
    const kids = all.filter((each) => open || !quiet.includes(each)).map((each) => branch(each, false));
    return { card, kids: quiet.length === 0 ? kids : [...kids, { card: { kind: "rest", id: seat.id, seats: quiet, open }, kids: [] }] };
  };

  const top = model.seats.find((seat) => seat.id === team);
  const trees = top === undefined ? [] : [branch(top, true)];
  if (!everyone) return trees;
  // Then the other tops, and last anybody only reached round a ring, so nobody is ever missing from the chart.
  for (const seat of [...(below.get(null) ?? []), ...model.seats]) if (!met.has(seat.id)) trees.push(branch(seat, true));
  return trees;
}
