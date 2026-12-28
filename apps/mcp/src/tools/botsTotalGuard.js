/**
 * The bots folder's about.md holds `daily_total`, the workspace's daily spending cap. Only an owner may write,
 * move, archive or restore it (or move the bots folder itself): an editor can change other notes, not the cap.
 */

const PROTECTED = new Set(["bots", "bots/about.md"]);

/** Whether `path` names the bots folder or its about.md, after the same normalization every write/move door uses. */
export function touchesBotsTotal(path) {
  if (typeof path !== "string") return false;
  // Trim before stripping slashes, matching what the write and move doors do with " /bots/about.md".
  const clean = path.trim().replace(/^\/+/, "").replace(/\/{2,}/g, "/").replace(/\/+$/, "").trim();
  return PROTECTED.has(clean);
}

/** The refusal for a non-owner changing the cap note or its folder, or null. */
export function botsTotalRefusal(store, paths) {
  if (store?.actor?.role === "owner") return null;
  if (!paths.some(touchesBotsTotal)) return null;
  return "refused: only a workspace owner can change the bots folder's about.md or the bots folder, because it holds the daily spending cap for all bots.";
}
