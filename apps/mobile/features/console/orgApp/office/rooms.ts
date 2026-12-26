/**
 * Who sits where in the office: a room for each team, one desk for each person however many positions they hold, one for
 * each empty position, and a break room for whoever has nothing waiting and is not at work. Where the rooms go is `floorPlan.ts`. Pure.
 */
import { isResting, reports, seatsHeldBy, type OrgLoad, type OrgModel, type OrgSeat } from "../model";

export interface OfficeDesk {
  /** The position the desk stands for: its holder's first in this team, or an empty one. */
  readonly seat: OrgSeat;
  /** How many other positions its holder has. */
  readonly more: number;
}

export interface OfficeRoom {
  readonly key: string;
  /** The position whose team sits here, where pressing the name picks that team; null where it is picked already. */
  readonly lead: string | null;
  readonly name: string;
  /** The break room. */
  readonly rest: boolean;
  /** What waits on everyone in it. */
  readonly waiting: number;
  readonly desks: readonly OfficeDesk[];
}

export const FRONT = "front";
export const REST = "rest";

/** `team` and everyone below it, the nearest to it first, with the room each belongs to. A loop in the notes ends here. */
function placed(model: OrgModel, team: OrgSeat): { seat: OrgSeat; room: string }[] {
  const seen = new Set([team.id]);
  const out = [{ seat: team, room: FRONT }];
  for (let from = 0; from < out.length; ) {
    // One level at a time. Beside each other, whoever leads a team comes first, so a lead sits in their own room.
    const level = out.slice(from);
    from = out.length;
    const next = level.flatMap(({ seat, room }) =>
      reports(model, seat.id).filter((each) => !seen.has(each.id) && seen.add(each.id)).map((each) => {
        const leads = reports(model, each.id).some((below) => !seen.has(below.id));
        return { seat: each, room: seat.id === team.id && leads ? each.id : room, leads };
      }),
    );
    out.push(...next.filter((each) => each.leads), ...next.filter((each) => !each.leads));
  }
  return out;
}

export function roomsOf(model: OrgModel, team: OrgSeat, everyone: boolean, load: ReadonlyMap<string, OrgLoad>): OfficeRoom[] {
  const all = placed(model, team);
  const sitting = new Set<string>();
  const desks = new Map<string, OfficeDesk[]>();
  for (const { seat, room } of all) {
    if (seat.holder !== null) {
      if (sitting.has(seat.holder.id)) continue;
      sitting.add(seat.holder.id);
    }
    const key = seat.holder !== null && isResting(load.get(seat.holder.id)) ? REST : room;
    const more = seat.holder === null ? 0 : seatsHeldBy(model, seat.holder.id).length - 1;
    desks.set(key, [...(desks.get(key) ?? []), { seat, more }]);
  }
  const room = (key: string, name: string, lead: string | null): OfficeRoom => {
    // The empty desks stand together, after everyone.
    const here = [...(desks.get(key) ?? [])].sort((a, b) => Number(a.seat.holder === null) - Number(b.seat.holder === null));
    const waiting = here.reduce((sum, { seat }) => sum + (seat.holder === null ? 0 : (load.get(seat.holder.id)?.open ?? 0)), 0);
    return { key, lead, name, rest: key === REST, waiting, desks: here };
  };
  const teams = reports(model, team.id).filter((seat) => all.some((each) => each.room === seat.id));
  return [
    room(FRONT, everyone ? "Front office" : team.title, null),
    ...teams.map((seat) => room(seat.id, seat.title, seat.id)),
    room(REST, "Break room", null),
  ].filter((each) => each.desks.length > 0);
}

/** Every position's desk, by the position the desk stands for: somebody with four positions is at one of them. */
export function deskOf(model: OrgModel, rooms: readonly OfficeRoom[]): Map<string, string> {
  const at = new Map<string, string>();
  for (const { seat } of rooms.flatMap((room) => room.desks))
    for (const each of seat.holder === null ? [seat] : seatsHeldBy(model, seat.holder.id)) at.set(each.id, seat.id);
  return at;
}

const DAY = 86_400_000;
/** No more trips than this are kept: the newest between two desks, the latest first. */
const TRIPS = 6;

/** The mail of the last day as trips from one desk to another. Mail nobody here sent, or sent to themselves, is none. */
export function tripsOf(mail: readonly { from: string | null; to: string; at: number }[], desks: ReadonlyMap<string, string>, now: number): [from: string, to: string][] {
  const out = new Map<string, [string, string]>();
  for (const each of [...mail].sort((a, b) => b.at - a.at)) {
    const [from, to] = [desks.get(each.from ?? ""), desks.get(each.to)];
    if (from === undefined || to === undefined || from === to || now - each.at > DAY || out.size === TRIPS) continue;
    out.set(`${from} ${to}`, [from, to]);
  }
  return [...out.values()];
}
