import { readAbout, type FolderListSource } from "@context/sdk/folder";
import { behindIndex } from "./indexedLifecycles";

/**
 * Read by name each sheet the index's answer here tells at another save than the listing named (`behindIndex`): saved
 * between the two calls. What is read is what the page holds, so its row draws it. One at a time, as there is rarely one.
 */
export async function readBehindIndex(source: FolderListSource): Promise<void> {
  for (const path of behindIndex(source)) await readAbout(source, path, true, { priority: "readAhead" }).catch(() => undefined);
}
