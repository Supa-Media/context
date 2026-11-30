/**
 * The data folder before there is one. A workspace has none until its first
 * source or metric (the data sources boards, 13), and the Data page is still
 * where `?note=data` and the sidebar's Data source… lead. Listing a folder
 * that is not there answers not-found, which took the selection with it and
 * left the page to vanish a moment after it drew. So while the top level is
 * listed and has nothing at the data folder's default name, that path is
 * drawn as the Data page of a data folder not made yet, and the first source
 * or metric makes it (`useDataMaking.ensureDataFolder`).
 */

import { DATA_FOLDER } from "@context/shared/src/folderRoles.cjs";
import { dataFolderFound } from "../jobIcons/folderJobs";
import type { FileEntry, FolderListing } from "../types";

/**
 * Whether the data folder is known not to be there yet: it is still the
 * default name (no folder does the Data job), the top level has been listed,
 * and nothing at the top level has that path. Unknown (the root not listed
 * yet) is not absent.
 */
export function dataFolderAbsent(listingOf: (path: string) => FolderListing | undefined, dataFolder: string): boolean {
  if (dataFolder !== DATA_FOLDER) return false;
  const root = listingOf("");
  if (root === undefined) return false;
  return !root.entries.some((entry) => entry.path === DATA_FOLDER);
}

/** The folder entry the browse pane draws for `path` when it is the data folder not made yet, else null. */
export function absentDataFolderEntry(listings: Readonly<Record<string, FolderListing | undefined>>, path: string): FileEntry | null {
  if (path !== DATA_FOLDER || dataFolderFound(listings) !== null) return null;
  const root = listings[""];
  if (root === undefined || !dataFolderAbsent((at) => listings[at], path)) return null;
  const top = root.folderDefault;
  return { kind: "folder", path, name: DATA_FOLDER, visibility: top, inherited: top, exception: false, readOnly: false };
}
