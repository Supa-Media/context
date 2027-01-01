/**
 * The office's hand-drawn lines as SVG paths: the walls with a gap for each door, a desk, the break room's table, and the
 * way an envelope goes. Seeded, so everything keeps one drawing. Pure.
 */
import { handLine, pathOf, SKETCH_MESS, seededRandom, seedOf } from "../../../../design/components/sketch/sketchGeometry";
import { HALL, type FloorPlan } from "./floorPlan";

type Point = readonly [number, number];

/** A pencil line through some corners, each side drawn by itself. */
function pencil(corners: readonly Point[], seed: number): string {
  const random = seededRandom(seed);
  return corners.slice(1).map((to, i) => pathOf(handLine(corners[i]!, to, random, SKETCH_MESS))).join("");
}

/** Half a doorway, and how far the outer walls reach into a hall before it opens. */
const DOOR = 28;
const REACH = 8;

export function wallPaths({ width, height, rooms, halls }: FloorPlan): string[] {
  const lines: Point[][] = [];
  if (rooms.length === 0) return [];
  // The outside, open at both ends of every hall.
  let from = 0;
  for (const hall of halls) {
    const side: (x: number) => Point[] = (x) => [[x, from], [x, hall + REACH]];
    lines.push(side(0), side(width));
    from = hall + HALL - REACH;
  }
  lines.push([[0, from], [0, height]], [[width, from], [width, height]], [[0, 0], [width, 0]], [[0, height], [width, height]]);
  for (const room of rooms) {
    const end = room.x + room.width;
    const middle = room.x + room.width / 2;
    const y = room.door === "bottom" ? room.y + room.height : room.y;
    lines.push([[room.x, y], [middle - DOOR, y]], [[middle + DOOR, y], [end, y]]);
    // Its back wall, where a hall runs behind it.
    if (room.door === "top" && room.y + room.height < height) lines.push([[room.x, room.y + room.height], [end, room.y + room.height]]);
    if (room.x > 0) lines.push([[room.x, room.y], [room.x, room.y + room.height]]);
  }
  return lines.map((line, i) => pencil(line, 31 + i * 7));
}

/** The desk's own box, which every piece below is drawn in. */
export const DESK_BOX = { width: 92, height: 40 } as const;

const box = (x: number, y: number, w: number, h: number, seed: number) => pencil([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], seed);
export const deskPaths = (id: string) => ({ edge: box(3, 5, 86, 31, seedOf(id)), laptop: box(11, 13, 19, 13, seedOf(id) + 1) });

function round(cx: number, cy: number, rx: number, ry: number, seed: number): string {
  const points = Array.from({ length: 33 }, (_, i): Point => {
    const turn = (i / 32) * 2 * Math.PI;
    const wobble = 1 + 0.02 * Math.sin(3 * turn + seed);
    return [cx + rx * wobble * Math.cos(turn), cy + ry * wobble * Math.sin(turn)];
  });
  return `${pathOf(points)}Z`;
}
/** The break room's table, and the cup on it from above. */
export const tablePaths = (id: string) => ({ table: round(46, 20, 38, 16, seedOf(id) % 6), cup: `${round(62, 21, 7, 6.5, 1)}${round(62, 21, 4, 3.6, 3)}M69 19C74 18 74 25 68.5 24` });

/** A sheet for every five asks, seven at the most: a pile says how much at a glance, and the number how much exactly. */
export const sheetsFor = (open: number): number => Math.min(7, Math.ceil(open / 5));
export interface Sheet {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
}
export function pile(id: string, open: number): Sheet[] {
  const seed = seedOf(id);
  return Array.from({ length: sheetsFor(open) }, (_, i) => ({ x: 62 + (i % 2), y: 18 - i * 2.4, turn: ((seed >> i) % 7) - 3 }));
}

/** An envelope's way between two desks, in even steps: a low arc, over whatever is between them. */
export function flight(from: Point, to: Point, steps = 12): Point[] {
  const [mx, my] = [(from[0] + to[0]) / 2, Math.max(0, Math.min(from[1], to[1]) - 50)];
  return Array.from({ length: steps + 1 }, (_, i): Point => {
    const k = i / steps;
    const at = (a: number, m: number, b: number) => (1 - k) ** 2 * a + 2 * k * (1 - k) * m + k ** 2 * b;
    return [at(from[0], mx, to[0]), at(from[1], my, to[1])];
  });
}
