import { dataFolderNow } from "../jobIcons/jobFoldersNow";
import { dataPageKind } from "./sources";

/**
 * Whether `folder` is drawn by the data folder's page rather than as a
 * listing. Its own module so the folder view can ask without loading the page
 * (`DataFolderPageEntry`).
 */
export function isDataPage(folder: string): boolean {
  return dataPageKind(folder, dataFolderNow()) !== null;
}
