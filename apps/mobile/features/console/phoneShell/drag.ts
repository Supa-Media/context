/**
 * The phone shell's swipes, as numbers: when a drag is a swipe and where it lands. No view and no platform in it, so
 * the browser's touch events and the phone's own gesture thread follow the same rules (`DragTrack`). The numbers are
 * the ones in the mock Dev2 approved on 2026-12-24.
 *
 * `x` is how far the page has moved: positive with the files showing on the left, negative with the note's tools on
 * the right, 0 closed. The functions marked `worklet` also run on the phone's gesture thread.
 */

/** The files drawer's share of the screen's width; the page keeps the rest, as a way back. */
export const FILES_SHARE = 0.84;
/** The note tools' share. */
export const TOOLS_SHARE = 0.88;
/** How far a finger moves before the drag is anything (pt). */
export const CLAIM_AFTER = 12;
/** How much more across than down it has to be, so scrolling a note never opens a drawer. */
export const ACROSS = 1.5;
/** Past this share of the drawer a slow drag settles open. */
const SETTLE_AT = 0.45;
/** A flick this fast (pt per ms) decides by its direction alone. */
const FLICK = 0.35;

/** What a drag is so far: not yet anything, a scroll to be left alone, or a swipe. */
export type Claim = "wait" | "scroll" | "swipe";

export function claimOf(dx: number, dy: number): Claim {
  "worklet";
  const across = Math.abs(dx);
  const down = Math.abs(dy);
  if (across >= CLAIM_AFTER && across >= ACROSS * down) return "swipe";
  if (down >= CLAIM_AFTER) return "scroll";
  return "wait";
}

/** How far the page may move in a drag that began at `from` towards `dx`: one drawer, never through to the other. */
export function rangeOf(from: number, dx: number, left: number, right: number): [number, number] {
  "worklet";
  if (from > 0) return [0, left];
  if (from < 0) return [-right, 0];
  return dx > 0 ? [0, left] : [-right, 0];
}

export function follow(from: number, dx: number, range: readonly [number, number]): number {
  "worklet";
  return Math.max(range[0], Math.min(range[1], from + dx));
}

/** Where the page rests when the finger lifts at `x`, moving at `velocity` pt per ms. */
export function settle(x: number, velocity: number, left: number, right: number): number {
  "worklet";
  if (x > 0) return velocity > FLICK || (x > left * SETTLE_AT && velocity > -FLICK) ? left : 0;
  if (x < 0) return velocity < -FLICK || (x < -right * SETTLE_AT && velocity < FLICK) ? -right : 0;
  return 0;
}

/** Past this share of the screen a slow drag goes back; a shorter one needs a flick. */
const BACK_AT = 0.4;
const BACK_FLICK = 0.45;

/** Whether a page dragged `x` to the right, let go at `velocity` pt per ms, goes back to the one under it. */
export function goesBack(x: number, velocity: number, width: number): boolean {
  "worklet";
  return x > 0 && (velocity > BACK_FLICK || (x > width * BACK_AT && velocity > -BACK_FLICK));
}
