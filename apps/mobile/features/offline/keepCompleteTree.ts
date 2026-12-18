/**
 * The off switch for keeping the last complete answer on screen while a new
 * one cannot be had (SUPA-242, piece 2: deploys that people and bots never
 * notice).
 *
 * A production deploy restarts the workspace's object. For a few seconds the
 * server either fails or answers "not yet" (`available: false`), and a folder
 * page drew that answer as the whole folder: the Bots page said "No bots yet",
 * a bot folder said it had no card, until somebody reloaded (2026-12-17, PR 960
 * deploy). With this on, a list keeps the last complete answer the server gave
 * this session until a new complete one arrives, and swaps it in the moment it
 * does.
 *
 * On by default. Off for every build with `EXPO_PUBLIC_KEEP_COMPLETE_TREE=off`,
 * or for one browser with `localStorage["context.lc.keepCompleteTree"] = "off"`
 * (read once per call, so no reload of the code is needed).
 */

export const KEEP_COMPLETE_TREE_KEY = "context.lc.keepCompleteTree";

export function keepsCompleteTree(): boolean {
  if (process.env.EXPO_PUBLIC_KEEP_COMPLETE_TREE === "off") return false;
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (storage?.getItem(KEEP_COMPLETE_TREE_KEY) === "off") return false;
  } catch {
    // A browser blocking site data throws on the property itself: the default stands.
  }
  return true;
}
