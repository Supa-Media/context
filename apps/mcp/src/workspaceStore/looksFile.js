/**
 * `.context/folder-icons.json`, written behind each change to a workspace's icons from the copy its object holds
 * (`looksRows.js`), so the bucket keeps them in the format it always had. Nothing reads it back.
 */

import { FOLDER_ICONS_KEY, serializeFolderIcons } from "../../../../packages/shared/src/folderIcons.cjs";

/** Times one call goes round when a change lands while it writes. The next change writes what is still owed. */
const ROUNDS = 3;

/**
 * Write the file where it is owed, or anyway with `always` (a workspace whose bucket changed). Answers whether the file
 * is up to date. `client` is the workspace's own, and `store` its bucket.
 */
export async function fileIcons(client, store, { always = false } = {}) {
  for (let round = 0; round < ROUNDS; round += 1) {
    const held = await client.looks.get();
    if (held.carried !== true) return false;
    if (round === 0 && !always && held.filed >= held.version) return true;
    await store.put(FOLDER_ICONS_KEY, serializeFolderIcons(held.icons));
    if ((await client.looks.filed({ version: held.version })).owed !== true) return true;
  }
  return false;
}
