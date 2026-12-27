/**
 * Where the office's rooms and desks go, for the width there is. Rooms stand in rows with a hall under the first and
 * between the rest; of all the ways to share them out it takes the lowest one, so most companies fit without scrolling.
 * On a phone they are one column of plain lists. Pure: `OrgOffice` draws what this says.
 */
import type { OfficeDesk, OfficeRoom } from "./rooms";

export const DESK = { width: 120, height: 152 } as const;
export const HALL = 64;
export const ROOM = { head: 44, pad: 16, least: 168 } as const;
/** On a phone: the room's name is a 44 target inside its head, and the desks share the width. */
const PHONE = { head: 52, desk: 104, gap: 16 } as const;
/** A title's second line, which only a phone's desk takes (`OfficeDesk`). */
const SECOND_LINE = 18;
/** Room a floor lower than its page may add to each row. */
const LOOSE = 40;
/** The narrowest floor that still holds the hall's area and a plant at each end. */
const LEAST_FLOOR = 440;

export interface PlacedDesk extends OfficeDesk {
  /** From the floor's own corner. */
  readonly x: number;
  readonly y: number;
}
export interface PlacedRoom extends Omit<OfficeRoom, "desks"> {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The wall its door is in, onto the nearest hall. */
  readonly door: "top" | "bottom";
  readonly desks: readonly PlacedDesk[];
}
export interface FloorPlan {
  readonly width: number;
  readonly height: number;
  readonly desk: { readonly width: number; readonly height: number };
  readonly rooms: readonly PlacedRoom[];
  /** Each hall's top edge. The first holds the team's area. */
  readonly halls: readonly number[];
}

/** How wide a room is with its desks `deep` rows deep. */
const widthAt = (room: OfficeRoom, deep: number) => Math.max(Math.ceil(room.desks.length / deep) * DESK.width, ROOM.least) + ROOM.pad * 2;
/** Its lines of desks at that depth: a few desks stand in fewer. */
const linesOf = (room: OfficeRoom, deep: number) => Math.ceil(room.desks.length / Math.ceil(room.desks.length / deep));
const heightAt = (deep: number) => deep * DESK.height + ROOM.head + ROOM.pad;

/** The fewest rows of desks that let these rooms stand side by side; null where they never do. */
function deepOf(rooms: readonly OfficeRoom[], width: number): number | null {
  const most = Math.max(...rooms.map((room) => room.desks.length));
  for (let deep = 1; deep <= most; deep++) if (rooms.reduce((sum, room) => sum + widthAt(room, deep), 0) <= width) return deep;
  return rooms.length === 1 ? most : null;
}

interface Row {
  readonly rooms: readonly OfficeRoom[];
  readonly deep: number;
  readonly wide: number;
}

/** Rooms of a like size share a row, so none stands half empty. The one with the first room goes on top. */
function rowsOf(rooms: readonly OfficeRoom[], width: number): Row[] {
  const sized = [...rooms].sort((a, b) => a.desks.length - b.desks.length);
  const best: { cost: number; rows: Row[] }[] = [{ cost: 0, rows: [] }];
  for (let end = 1; end <= sized.length; end++) {
    for (let start = 0; start < end; start++) {
      const these = sized.slice(start, end);
      const deep = deepOf(these, width);
      if (deep === null) continue;
      const wide = these.reduce((sum, room) => sum + widthAt(room, deep), 0);
      // Between two ways of about one height, the one whose rows fill the floor and whose rooms are full to the back.
      const bare = these.reduce((sum, room) => sum + deep - linesOf(room, deep), 0);
      const cost = best[start]!.cost + heightAt(deep) + HALL + (1 - Math.min(1, wide / width)) * 20 + bare * 20;
      if (best[end] === undefined || cost < best[end].cost) best[end] = { cost, rows: [...best[start]!.rows, { rooms: these, deep, wide }] };
    }
  }
  const rows = best[sized.length]!.rows.map((row) => ({ ...row, rooms: rooms.filter((room) => row.rooms.includes(room)) }));
  const first = rows.findIndex((row) => row.rooms.includes(rooms[0]!));
  return [rows[first]!, ...rows.filter((_, i) => i !== first)];
}

/** Desks in even rows, the last one centred under the others. */
function seated(room: OfficeRoom, deep: number, x: number, y: number, width: number): PlacedDesk[] {
  const across = Math.max(1, Math.ceil(room.desks.length / deep));
  return room.desks.map((desk, i) => {
    const row = Math.floor(i / across);
    const here = Math.min(across, room.desks.length - row * across);
    return { ...desk, x: x + (width - here * DESK.width) / 2 + (i % across) * DESK.width, y: y + ROOM.head + row * DESK.height };
  });
}

/** How much of the page's width a floor may take: a small team in a big page stands squarer than it could. */
const SHARES = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4];

/** Of the floors for this page, the one nearest its shape. One that must scroll takes all the width there is. */
export function planFloor(rooms: readonly OfficeRoom[], page: { width: number; height: number }): FloorPlan {
  if (rooms.length === 0) return { width: 0, height: 0, desk: DESK, rooms: [], halls: [] };
  const fit = (plan: FloorPlan) => Math.min(page.width / plan.width, page.height / plan.height);
  const plans = SHARES.map((share) => floorAt(rooms, share, page));
  return plans.reduce((best, plan) => (fit(plan) > fit(best) + 0.01 ? plan : best));
}

function floorAt(rooms: readonly OfficeRoom[], share: number, page: { width: number; height: number }): FloorPlan {
  const most = Math.max(page.width * share, Math.min(page.width, LEAST_FLOOR), ROOM.least + ROOM.pad * 2);
  const rows = rowsOf(rooms, most);
  const width = Math.min(most, Math.max(LEAST_FLOOR, Math.max(...rows.map((row) => row.wide)) * 1.25));
  const halls = Math.max(1, rows.length - 1);
  const low = rows.reduce((sum, row) => sum + heightAt(row.deep), 0) + halls * HALL;
  const spare = Math.max(0, Math.min(LOOSE, Math.floor((page.height - low) / rows.length)));
  const out: PlacedRoom[] = [];
  const tops: number[] = [];
  let y = 0;
  rows.forEach((row, i) => {
    const height = heightAt(row.deep) + spare;
    const grow = (width - row.wide) / row.rooms.length;
    let x = 0;
    for (const each of row.rooms) {
      const wide = widthAt(each, row.deep) + grow;
      out.push({ ...each, x, y, width: wide, height, door: i === 0 ? "bottom" : "top", desks: seated(each, row.deep, x, y + spare / 2, wide) });
      x += wide;
    }
    y += height;
    if (i < halls) {
      tops.push(y);
      y += HALL;
    }
  });
  return { width, height: y, desk: DESK, rooms: out, halls: tops };
}

/** One column: each room's desks in lines of three on a phone, more on anything wider. */
export function planColumn(rooms: readonly OfficeRoom[], width: number): FloorPlan {
  const across = Math.max(1, Math.floor(width / PHONE.desk));
  const desk = { width: width / across, height: DESK.height + SECOND_LINE };
  let y = 0;
  const out = rooms.map((room): PlacedRoom => {
    const top = y;
    const height = PHONE.head + Math.ceil(room.desks.length / across) * desk.height + PHONE.gap;
    y += height;
    return { ...room, x: 0, y: top, width, height, door: "top", desks: room.desks.map((each, i) => ({ ...each, x: (i % across) * desk.width, y: top + PHONE.head + Math.floor(i / across) * desk.height })) };
  });
  return { width, height: y, desk, rooms: out, halls: [] };
}
