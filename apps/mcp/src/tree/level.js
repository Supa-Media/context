/**
 * One level of the tree: the names directly in a folder, for a caller that needs no more than that (the connect
 * sketch's top level, `mcp/sessionInstructions.js`).
 *
 * Where this session reads the workspace's object, the level is its one-level answer (`store.treeChildren`,
 * `workspaceStore/manifest.js` `childrenPage`): one key per child the reader may see. Else, and where the object does
 * not serve the ask, it is the served listing's (`tree/served.js`), which reads every key under the folder to name its
 * children: in @supa every new connection read the whole tree, about ten thousand keys, for twelve names (2026-12-24).
 *
 * Either way the answer is the shape `listImmediateLayout` gives, and the caller judges every name with `canSee`, as
 * it judged the listing's.
 */

import { listImmediateLayout } from "../notes/storage.js";
import { servedListingStore } from "./served.js";

/**
 * @param {object} store a session-bound store
 * @param {string} [folder] `""` for the top level
 * @returns {Promise<{objects: {key: string}[], prefixes: string[]}>} the notes directly in it, and its subfolders as
 *   `name/` prefixes; no dot folder
 */
export async function levelLayout(store, folder = "") {
  const prefix = folder === "" ? "" : `${folder}/`;
  const answer = typeof store?.treeChildren === "function" ? await store.treeChildren([folder]) : null;
  if (answer === null) return await listImmediateLayout(servedListingStore(store), prefix);
  const objects = [];
  const prefixes = new Set();
  for (const key of answer[folder]) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (rest === "" || rest.startsWith(".")) continue;
    if (slash === -1) objects.push({ key });
    else prefixes.add(`${prefix}${rest.slice(0, slash + 1)}`);
  }
  return { objects, prefixes: [...prefixes] };
}
