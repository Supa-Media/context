import { layout, space } from "../../design/tokens";

/** How far the bar of tabs floats off the bottom edge: into the home indicator's own band a little, never under 16. */
export function barGapFor(safeAreaBottom: number): number {
  return Math.max(safeAreaBottom - space.x2, space.x4);
}

/** What the bar covers at the foot of a list, the fade over it included; a list ends above this. */
export function barRoomFor(safeAreaBottom: number): number {
  return barGapFor(safeAreaBottom) + layout.phoneTabBar + FADE_OVER;
}

/** The fade begins this far over the bar. */
const FADE_OVER = 28;
