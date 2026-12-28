/** The hand-drawn ring beside an area's name: a pencil circle, and a thicker stroke as far round as its number has come. */
import { pathOf, seededRandom, seedOf } from "../../../design/components/sketch/sketchGeometry";

/** Every ring is drawn in a box of this size and scaled from there. */
export const RING_BOX = 18;
const STEPS = 40;

/** `part` of the way round from the top, wandering a little off `radius` as a hand does. One `seed` keeps one drawing. */
export function ringPath(part: number, radius: number, seed: string): string {
  const random = seededRandom(seedOf(seed));
  const [a, b] = [random() * Math.PI * 2, random() * Math.PI * 2];
  return pathOf(
    Array.from({ length: STEPS + 1 }, (_, i): readonly [number, number] => {
      const k = (i / STEPS) * part;
      const t = k * 2 * Math.PI - Math.PI / 2;
      const r = radius + 0.35 * Math.sin(2 * t + a) + 0.22 * Math.sin(3 * t + b) - k * 0.35;
      return [RING_BOX / 2 + r * Math.cos(t), RING_BOX / 2 + r * Math.sin(t)];
    }),
  );
}

export const TICK = "M6 9.3L8.2 11.4L12 6.6";
