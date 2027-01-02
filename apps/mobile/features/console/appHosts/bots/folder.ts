export { toFileError } from "../../files/browser/errors";
export { agentName } from "../../files/folderPage/agents";
export type { AreaNode, AreaReader } from "../../files/folderPage/areaSeat";
export { AREAS } from "../../files/folderPage/areasHere";
export { BOTS_FOLDER, botCardsIn, botsFolder, botsFolderOfBot, cardChanges, cardOf, cardSlug, isBotCardPath } from "../../files/folderPage/cards";
export type { Card } from "../../files/folderPage/cards";
export { areaTitle } from "../../files/folderPage/noteLines";
export { cachedFolder, readFolder } from "../../files/folderPage/pageCache";
export { clockAt } from "../../files/folderPage/routineState";
export type { RoutineStateNow } from "../../files/folderPage/routineState";
export { useAreaRoutineState } from "../../files/folderPage/useAreaRoutineState";
export type { FolderPageHost, PropertyChanges } from "../../files/folderPage/useFolderPage";
export { useHolders } from "../../files/folderPage/useHolders";
export { projectsFolderNow } from "../../files/jobIcons/jobFoldersNow";
export type { FolderListSource, ListNote, PropertyValue } from "../../files/listBlock/model";
export type { OwnerSearch } from "../../files/owners";
export { isReadCancelled } from "../../files/readCancelled";
export type { FileEntry } from "../../files/types";
export { useAreasOn } from "../../plugins/areasOn";

/** The console's fallback Areas page reads the seat before handing the remaining props to Bots. */
declare module "@context/bots/host/folder" {
  interface FolderPageHost {
    readonly seat?: import("../../files/folderPage/useFolderPage").FolderPageHost["seat"];
  }
}

type Fits<Host extends Contract, Contract> = Host;
export type HostFolder = Fits<typeof import("./folder"), typeof import("@context/bots/host/folder")>;
