/**
 * The bots folder's note holds `daily_total`, the workspace's daily spending cap. Only an owner may write, move,
 * copy over, archive, trash, delete or restore it: an editor can save any other note, but not lift the owner's limit.
 */

const BOTS_FOLDER = "bots";
const BOTS_TOTAL = "bots/about.md";

/** Whether any of `paths` names the cap note or its folder (after the same normalization the file ops do). */
export function touchesBotsTotal(paths: readonly (string | null | undefined)[]): boolean {
  return paths.some((path) => {
    if (typeof path !== "string") return false;
    // Trim BEFORE stripping slashes: the file ops trim again later, so " /bots/about.md" must not slip past.
    const clean = path.trim().replace(/^\/+/, "").replace(/\/{2,}/g, "/").replace(/\/+$/, "").trim();
    return clean === BOTS_TOTAL || clean === BOTS_FOLDER;
  });
}

/** Refuses a non-owner changing the cap note or its folder. */
export function requireBotsTotalOwner(role: string, paths: readonly (string | null | undefined)[]): void {
  if (role !== "owner" && touchesBotsTotal(paths)) {
    throw new Error("Only a workspace owner can change the bots' daily total.");
  }
}
