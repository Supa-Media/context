/** What the list on the left names: the teams, what a search finds, and the few things most worth opening. Pure. */
import { areasInside, inOrder, isBusy, reports, seatsHeldBy, under, type OrgArea, type OrgHolder, type OrgLoad, type OrgMetric, type OrgModel, type OrgSeat } from "../model";
import { along, standingOf, type Reading } from "../readingWords";

export interface TeamRow {
  readonly seat: OrgSeat;
  readonly depth: number;
  readonly count: number;
}

/** Everyone, then each position with people under it, set in by how far down it is. The picked one is listed whoever it has. */
export function teamRows(model: OrgModel, top: OrgSeat | null, picked: string | null): TeamRow[] {
  const listed = (seat: OrgSeat) => reports(model, seat.id).length > 0 || seat.id === picked;
  const seen = new Set<string>();
  const rows = (seat: OrgSeat, depth: number): TeamRow[] => {
    if (seen.has(seat.id)) return [];
    seen.add(seat.id);
    return [{ seat, depth, count: under(model, seat.id).length + 1 }, ...reports(model, seat.id).filter(listed).flatMap((each) => rows(each, depth + 1))];
  };
  // A second position with nobody above it is beside the first one's people: only one of them is Everyone.
  const others = reports(model, null).filter((seat) => seat.id !== top?.id && listed(seat));
  return [...(top === null ? [] : rows(top, 0)), ...others.flatMap((seat) => rows(seat, 1))];
}

export interface Look {
  readonly busy: readonly { readonly seat: OrgSeat; readonly holder: OrgHolder; readonly load: OrgLoad }[];
  readonly off: readonly { readonly area: OrgArea; readonly metric: OrgMetric; readonly reading: Reading }[];
  readonly vacant: OrgSeat | null;
}

/** In the picked team: the two with the most waiting on them, the three metrics furthest from their targets, and a position nobody holds. */
export function needsLook(input: { model: OrgModel; inTeam: ReadonlySet<string>; load: ReadonlyMap<string, OrgLoad>; usual: number; now: number; reading: (metric: OrgMetric) => Reading }): Look {
  const { model, inTeam, load, usual, now } = input;
  const team = inOrder(model.seats.filter((seat) => inTeam.has(seat.id)), (seat) => seat.title);
  const holders = new Map<string, { seat: OrgSeat; holder: OrgHolder; load: OrgLoad }>();
  for (const seat of team) {
    const pile = seat.holder === null ? undefined : load.get(seat.holder.id);
    if (seat.holder !== null && pile !== undefined && isBusy(pile, usual) && !holders.has(seat.holder.id)) holders.set(seat.holder.id, { seat, holder: seat.holder, load: pile });
  }
  const off = model.areas
    .filter((area) => area.seat !== null && inTeam.has(area.seat))
    .flatMap((area) => area.metrics.map((metric) => ({ area, metric, reading: input.reading(metric) })))
    .filter((each) => standingOf(each.reading) === "off")
    .sort((a, b) => along(a.reading, a.metric, now) - along(b.reading, b.metric, now) || a.metric.name.localeCompare(b.metric.name));
  return {
    busy: [...holders.values()].sort((a, b) => b.load.open - a.load.open).slice(0, 2),
    off: off.slice(0, 3),
    vacant: team.find((seat) => seat.holder === null) ?? null,
  };
}

export interface Found {
  readonly seats: readonly OrgSeat[];
  readonly areas: readonly OrgArea[];
  readonly metrics: readonly { readonly area: OrgArea; readonly metric: OrgMetric }[];
}

/** Whatever has the words in its name. A person or bot finds every position they hold. */
export function searchOrg(model: OrgModel, said: string, workspace: string): Found {
  const query = said.trim().toLowerCase();
  if (query === "") return { seats: [], areas: [], metrics: [] };
  const has = (words: string) => words.toLowerCase().includes(query);
  const people = new Set(model.seats.flatMap((seat) => (seat.holder !== null && has(seat.holder.name) ? seatsHeldBy(model, seat.holder.id).map((each) => each.id) : [])));
  const whole = model.areas.filter((area) => area.id === model.root);
  const down = (parent: string | null, deep: number): OrgArea[] => (deep > 20 ? [] : areasInside(model, parent).flatMap((area) => [area, ...down(area.id, deep + 1)]));
  const areas = [...whole, ...down(null, 0)];
  return {
    seats: inOrder(model.seats, (seat) => seat.title).filter((seat) => has(seat.title) || people.has(seat.id)),
    areas: areas.filter((area) => has(area.id === model.root ? workspace : area.name)),
    metrics: areas.flatMap((area) => area.metrics.map((metric) => ({ area, metric }))).filter(({ metric }) => has(metric.name) || has(metric.short)),
  };
}
