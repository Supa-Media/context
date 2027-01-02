/**
 * The Areas folder's page, read ahead as soon as the workspace is listed, so
 * opening it draws the seats and their readings at once, the way the Projects
 * List does (owner, 2026-11-24: "the areas page takes like half a second to 2
 * seconds to load").
 *
 * The Projects List is drawn from the listing the browser already holds; the
 * Areas page waits for its folder's notes, since a seat is its `about.md`'s
 * front matter, and then for each area's `metrics.csv`. Both are read here
 * through the same caches the page draws from (`pageCache`, `useReadings`), so
 * the page finds them there, and a read still on its way is shared, not
 * repeated. The Areas read holds every sub-area's notes and sheets too
 * (`cachedFolder`), so a sub-area opens at once as well, its description
 * included (`preloadWords`).
 */

import type { FolderListSource } from "../../listBlock/model";
import type { FolderReadOptions } from "../../readCancelled";
import { readingAhead } from "../pageCache";
import { preloadWords, readAhead } from "../preloadProjects";
import { areaTree } from "./seat";
import { metricFolders, readReadings } from "./useReadings";

export function preloadAreas(source: FolderListSource | undefined, root: string, asked?: FolderReadOptions): void {
  if (source === undefined || root === "") return;
  const options = readingAhead(source, asked);
  const readBody = source.readBody;
  void readAhead(source, root, options)
    .then((read) =>
      Promise.all([
        // The page draws these for a while without reading them again, so they are the server's.
        readBody === undefined ? undefined : readReadings(readBody, metricFolders(areaTree(root, root, read.notes)), asked),
        preloadWords(source, root, read, options),
      ]),
    )
    .catch(() => {});
}
