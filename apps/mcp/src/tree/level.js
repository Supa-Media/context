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

import { listAllKeys, listImmediateLayout } from "../notes/storage.js";
import { objectOf, servedListingStore, TreeUnavailable } from "./served.js";

/** Whether this session's listings are the workspace object's, which can narrow one (`folderEntries`). */
export const objectLists = (store) => typeof store?.treeChildren === "function" && typeof store?.treeManifest === "function";

/** Pages one narrowed listing may read, as the served listing's own bound (`MANIFEST_PAGES`). */
const PAGES = 50;

/**
 * The keys under `folder` the tree hands this grant, as listed objects, narrowed where the workspace's object can
 * narrow them: `depth` levels of the folder and a deeper folder's front note (`workspaceStore/manifest.js`
 * `withinDepth`), or `only: "abouts"` for the `about.md` notes alone. The object then reads and judges only those
 * rows, not every file beside them. **The narrowing is a saving, never a filter**: the control plane's listing does
 * not narrow and answers the whole subtree, so the caller keeps the keys it wants and judges each with `canSee`, as it
 * did the whole listing. Throws `TreeUnavailable` as the served listing does.
 *
 * @param {object} store a session-bound store
 * @param {string} folder not the root
 * @param {{depth?: number, only?: "abouts"}} narrowing
 */
export async function folderEntries(store, folder, narrowing = {}) {
  const prefix = `${folder}/`;
  // No manifest to narrow (a store inside the credential barrier, or none): the served listing answers or refuses.
  if (typeof store?.treeManifest !== "function") return await listAllKeys(servedListingStore(store), prefix);
  const objects = [];
  let cursor;
  for (let page = 0; page < PAGES; page += 1) {
    let answer;
    try {
      answer = await store.treeManifest({ folder, ...narrowing, ...(cursor === undefined ? {} : { cursor }) });
    } catch (error) {
      throw error instanceof TreeUnavailable ? error : new TreeUnavailable("failed");
    }
    if (!answer || answer.served !== true) throw new TreeUnavailable("not_served");
    if (!Array.isArray(answer.entries)) throw new TreeUnavailable("malformed");
    for (const entry of answer.entries) {
      if (entry && typeof entry.path === "string" && entry.path.startsWith(prefix)) objects.push(objectOf(entry));
    }
    if (answer.cursor === null) return objects;
    if (answer.cursor === cursor) break;
    cursor = answer.cursor;
  }
  throw new TreeUnavailable("endless");
}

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
