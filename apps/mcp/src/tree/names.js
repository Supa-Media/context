/**
 * "Is that name taken?", asked of the tree for the gateway's writes
 * (`docs/decisions/app-and-console/convex-tree-writes.md`).
 *
 * `move_note`, `archive_note` and `move_folder` used to GET every destination
 * before writing it.
 * Nothing but opening and editing a note reads the bucket now (owner,
 * 2026-10-13), so they ask the workspace's object (`ask: "names"`,
 * `workspaceStore/namesTaken.js`), which answers from its rows.
 *
 * **The tree can be a second or two behind this gateway's own writes**: a
 * write reports its touch after it answers (`activity/record.js`), and the
 * control plane re-checks it a moment later. So a name the tree calls free is
 * only an early answer, and every destination these tools write is written
 * `onlyIf: { absent: true }` (`moveSafetyRefusal` refuses a move on storage
 * that cannot hold that), which is the truth for a note written a second ago.
 * A name the tree calls taken is refused at once.
 *
 * Unfiltered names, for a writer only: a name taken by a note this grant
 * cannot see is taken, as it was over the bucket, and the tools decide what
 * to say with `canSee`.
 *
 * A store with no control plane has no tree to ask, so every name check is
 * refused there (`TreeUnavailable`, as `served.js` refuses every listing).
 */

import { TreeUnavailable } from "./served.js";

/** Names one ask may carry (`workspaceStore/namesTaken.js`). */
const NAMES_PER_ASK = 100;

/**
 * Which of `paths` the tree draws a file at, and which a folder at. Throws
 * `TreeUnavailable` when the tree does not serve the workspace, when the
 * control plane cannot be asked, or when the store has no control plane.
 *
 * @param {object} store a session-bound store
 * @param {string[]} paths
 * @returns {Promise<{ files: Set<string>, folders: Set<string> }>}
 */
export async function takenInTree(store, paths) {
  const files = new Set();
  const folders = new Set();
  const unique = [...new Set(paths)];
  if (unique.length === 0) return { files, folders };
  if (typeof store?.treeFacts !== "function") {
    // Inside the Convex credential barrier the rows are read directly (`lib/nodes/treeNames.ts`).
    if (typeof store?.treeListing?.taken !== "function") throw new TreeUnavailable();
    for (let at = 0; at < unique.length; at += NAMES_PER_ASK) {
      const answer = await store.treeListing.taken(unique.slice(at, at + NAMES_PER_ASK));
      for (const path of answer.files) files.add(path);
      for (const path of answer.folders) folders.add(path);
    }
    return { files, folders };
  }
  for (let at = 0; at < unique.length; at += NAMES_PER_ASK) {
    let answer;
    try {
      answer = await store.treeFacts({ ask: "names", paths: unique.slice(at, at + NAMES_PER_ASK) });
    } catch {
      throw new TreeUnavailable();
    }
    if (!answer || answer.served !== true) throw new TreeUnavailable();
    if (!Array.isArray(answer.files) || !Array.isArray(answer.folders)) throw new TreeUnavailable();
    for (const path of answer.files) if (typeof path === "string") files.add(path);
    for (const path of answer.folders) if (typeof path === "string") folders.add(path);
  }
  return { files, folders };
}
