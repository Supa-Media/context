/** The tree's entries as orient reads them, at one connection's clearance. No app's: areas, bots and the chart all start here. */

import { isVisibleTextFile } from "./survey.js";

/** Orient's area seats and a bot's check-in list only the folders they read (`visibleEntries`); `off` is the rollback. */
export const ORIENT_NARROW_LISTING_FLAG = "mcp.orient-narrow-listing";

/**
 * The entries this connection may see: the whole tree, or with `folders` only those folders' subtrees where the
 * listing can read them alone (`treeEntriesUnder`, flag `mcp.orient-narrow-listing`). A caller passes `folders` only
 * when it reads nothing outside them.
 */
export async function visibleEntries(store, scope, rules, overrides, folders = null) {
  if (typeof store?.treeEntries !== "function") return null;
  try {
    const narrow = Array.isArray(folders) && typeof store.treeEntriesUnder === "function";
    const entries = narrow ? await store.treeEntriesUnder(folders) : await store.treeEntries();
    return entries.filter(({ key }) => isVisibleTextFile(key, scope, rules, overrides));
  } catch {
    return null;
  }
}
