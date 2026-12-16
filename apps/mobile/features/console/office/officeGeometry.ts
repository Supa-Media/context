/**
 * The office's isometric projection, as plain numbers and SVG path data, so
 * the drawing stays a list of shapes and a test can check where things land.
 *
 * One floor tile is 44 × 22 on screen. Moving along `i` goes right and down,
 * along `j` left and down, and `z` lifts straight up.
 */
import { GRID } from "./officeModel";

export const TILE_W = 44;
export const TILE_H = 22;
/** How tall the two back walls stand. */
export const WALL = 76;
const PAD_X = 40;
const PAD_TOP = 34;
/** Room under the floor's front corner for the last row's tags and meters. */
const PAD_BOTTOM = 56;

const OX = GRID.d * (TILE_W / 2) + PAD_X;
const OY = WALL + PAD_TOP;

/** The drawing's own box; the view scales it to the width it is given. */
export const VIEW_W = (GRID.w + GRID.d) * (TILE_W / 2) + PAD_X * 2;
export const VIEW_H = OY + (GRID.w + GRID.d) * (TILE_H / 2) + PAD_BOTTOM;

export type Pt = readonly [number, number];

/** A floor point (i, j) lifted by z, on screen. */
export function iso(i: number, j: number, z = 0): Pt {
  return [OX + (i - j) * (TILE_W / 2), OY + (i + j) * (TILE_H / 2) - z];
}

export function points(list: readonly Pt[]): string {
  return list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

/** The floor rectangle (i, j, w, d) at height z, as a polygon's points. */
export function floorRect(i: number, j: number, w: number, d: number, z = 0): string {
  return points([iso(i, j, z), iso(i + w, j, z), iso(i + w, j + d, z), iso(i, j + d, z)]);
}

/** A box's three visible faces: top, the front-left (the j side) and the front-right (the i side). */
export function boxFaces(i: number, j: number, w: number, d: number, h: number, z = 0): { top: string; left: string; right: string } {
  return {
    top: floorRect(i, j, w, d, z + h),
    left: points([iso(i, j + d, z), iso(i + w, j + d, z), iso(i + w, j + d, z + h), iso(i, j + d, z + h)]),
    right: points([iso(i + w, j, z), iso(i + w, j + d, z), iso(i + w, j + d, z + h), iso(i + w, j, z + h)]),
  };
}

/** The painter's order: what sits further forward on the floor is drawn later. */
export function depth(i: number, j: number): number {
  return i + j;
}

/** A mail's arc from one desk to another: a quadratic curve that lifts over the floor. */
export function mailArc(from: Pt, to: Pt, lift = 46): { d: string; mid: Pt } {
  const a = iso(from[0], from[1], 24);
  const b = iso(to[0], to[1], 24);
  const c: Pt = [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - lift];
  // The curve's own midpoint (t = 0.5), where the envelope rides.
  const mid: Pt = [0.25 * a[0] + 0.5 * c[0] + 0.25 * b[0], 0.25 * a[1] + 0.5 * c[1] + 0.25 * b[1]];
  return { d: `M${a[0].toFixed(1)} ${a[1].toFixed(1)}Q${c[0].toFixed(1)} ${c[1].toFixed(1)} ${b[0].toFixed(1)} ${b[1].toFixed(1)}`, mid };
}

/**
 * A tag's width for its words. React Native's SVG cannot measure text, so it
 * is estimated from Instrument Sans at 12: about 6.3 a character, and a little
 * more when bold.
 */
export function tagWidth(words: string, bold = false): number {
  return Math.round(words.length * (bold ? 6.7 : 6.3)) + 12;
}

/** A tag to place: where it wants to sit (its top centre), how wide and how tall it is with its meter. */
export interface TagBox {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Room between two tags. */
const TAG_GAP = 2;

/**
 * Move tags apart so none overlaps another (the rubric's hard stop: no overlap). Tags are placed top to bottom;
 * one that would cover a tag already placed slides down below it, keeping its x, until it is clear. Pure, so a
 * test can hold the promise for any office.
 */
export function placeTags(tags: readonly TagBox[]): Map<string, number> {
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  const out = new Map<string, number>();
  const ordered = [...tags].sort((a, b) => a.y - b.y || a.x - b.x || a.key.localeCompare(b.key));
  for (const tag of ordered) {
    const left = tag.x - tag.w / 2;
    const right = tag.x + tag.w / 2;
    let top = tag.y;
    for (;;) {
      const hit = placed.find((p) => left < p.right + TAG_GAP && right > p.left - TAG_GAP && top < p.bottom + TAG_GAP && top + tag.h > p.top - TAG_GAP);
      if (hit === undefined) break;
      top = hit.bottom + TAG_GAP;
    }
    placed.push({ left, right, top, bottom: top + tag.h });
    out.set(tag.key, top);
  }
  return out;
}
