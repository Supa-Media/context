/**
 * The console's side of `@context/sdk/folder`: the folder page's own notes and reads, handed to an app under the
 * SDK's names. What draws is in `folderParts.ts`, so a read never loads a screen. `HostFolder` at the foot holds the two together, as `HostScreens` does (`screens.ts`).
 */
import { isProjectId as isWorkspaceId } from "../../../mcp/src/lists/projectId.js";
import { FRONT_NOTES } from "../../../mcp/src/lists/grammar.js";
import { botKey as nameKey } from "../console/faces/botIdentity";
import { errorWords } from "../console/files/browser/errorWords";
import { areaKey, projectAreaTag as areaTag } from "../console/files/folderPage/areas/areaProjects";
import { stopsRead } from "../console/files/folderPage/appHost/stopsRead";
import { ownerLabel } from "../console/files/folderPage/items";
import { folderItems } from "../console/files/folderPage/model";
import { groupByOwner } from "../console/files/folderPage/ownerGroups";
import {
  bodyClock,
  bodyKeptAt,
  cachedBody,
  folderReadsSettled,
  pageCacheGeneration,
  pageCacheVersion,
  readAbout,
  rememberedElsewhere,
  subscribePageCache,
} from "../console/files/folderPage/pageCache";
import { folderStatuses, groupOfStatus } from "../console/files/folderPage/statuses";
import { assigneeOf, comparePriority, ownersOf, priorityOf, priorityWord } from "../console/files/folderPage/taskProps";
import { archiveFolderNow, areasFolderNow } from "../console/files/jobIcons/jobFoldersNow";
import { baseName, parentPath } from "../console/files/paths";
import { isReadCancelled } from "../console/files/folderReadQueue";

/** The group a status word is in, by the list a folder has when it names none of its own. */
export function statusGroupOf(status: string) {
  return groupOfStatus(status, folderStatuses("", []).list);
}

export {
  archiveFolderNow,
  areaKey,
  areasFolderNow,
  areaTag,
  assigneeOf,
  baseName,
  bodyClock,
  bodyKeptAt,
  cachedBody,
  comparePriority,
  errorWords,
  folderItems,
  folderReadsSettled,
  FRONT_NOTES,
  groupByOwner,
  isReadCancelled,
  isWorkspaceId,
  nameKey,
  ownerLabel,
  ownersOf,
  pageCacheGeneration,
  pageCacheVersion,
  parentPath,
  priorityOf,
  priorityWord,
  readAbout,
  rememberedElsewhere,
  stopsRead,
  subscribePageCache,
};

type Fits<Host extends Contract, Contract> = Host;
/** Everything the SDK declares, supplied and of a type that fits. */
export type HostFolder = Fits<typeof import("./folder"), typeof import("@context/sdk/folder")>;
