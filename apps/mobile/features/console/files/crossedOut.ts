/**
 * The notes just archived, so the list they leave can show it (UI guide, section 6): one alone is crossed out and
 * slides away, several slide away together with no line.
 *
 * Marked by the action and read by the row on its way out, which knows only that it is gone: a note moved, renamed or
 * deleted closes up where it was.
 */
const archiving = new Map<string, "alone" | "together">();

/** How long a mark waits for its row to go. The row leaves in the render that follows the press. */
const FORGET_MS = 2_000;

function mark(path: string, how: "alone" | "together"): void {
  archiving.set(path, how);
  setTimeout(() => archiving.delete(path), FORGET_MS);
}

export const crossOut = (path: string): void => mark(path, "alone");

export function slideAway(paths: readonly string[]): void {
  for (const path of paths) mark(path, "together");
}

export const isCrossedOut = (path: string): boolean => archiving.get(path) === "alone";
export const isArchiving = (path: string): boolean => archiving.has(path);
