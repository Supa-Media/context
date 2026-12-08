/**
 * Whether the phone's floating bottom bar is put away while somebody reads
 * (phone audit 2026-12-08, N-P1: the bar sat over the words being read).
 *
 * Reading on, the bar goes; scrolling back up even a little, or coming back
 * near the top, it returns. Small moves are ignored so the bar does not
 * flicker under a resting thumb, and the first screen always shows it, so a
 * note opens with its tools in reach.
 */

/** Scrolled less than this from the top, the bar always shows. */
export const AWAY_AFTER = 120;
/** A move smaller than this, either way, changes nothing. */
export const AWAY_STEP = 12;

export function barAwayAfter(away: boolean, previousY: number, y: number): boolean {
  if (!Number.isFinite(y) || !Number.isFinite(previousY)) return away;
  if (y <= AWAY_AFTER) return false;
  const moved = y - previousY;
  if (moved >= AWAY_STEP) return true;
  if (moved <= -AWAY_STEP) return false;
  return away;
}
