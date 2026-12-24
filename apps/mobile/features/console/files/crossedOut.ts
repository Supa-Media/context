/**
 * The one note just archived, so the list it leaves can cross it out before it closes up (UI guide, section 6).
 *
 * Marked by the action and read by the row on its way out, which knows only that it is gone: a note moved, renamed or
 * deleted leaves with no line through it, and so do several notes archived together.
 */
const crossed = new Set<string>();

/** How long a mark waits for its row to go. The row leaves in the render that follows the press. */
const FORGET_MS = 2_000;

export function crossOut(path: string): void {
  crossed.add(path);
  setTimeout(() => crossed.delete(path), FORGET_MS);
}

export const isCrossedOut = (path: string): boolean => crossed.has(path);
