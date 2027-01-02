import type { NeedsMore, Nothing } from "../needsMore";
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

/** What Bots reads that is optional, so `Fits` alone would let the console rename it. `searchOwners` says who has left. */
type Host = import("../../files/folderPage/useFolderPage").FolderPageHost;
type Source = Pick<Host["source"], "readPicture" | "searchOwners" | "setProperty" | "storePicture">;
export type ReadByBots = Pick<Host, "botOwnerHandle" | "botRun" | "botsOnTex" | "tasks"> & { source: Source };

type Fits<Host extends Contract, Contract> = Host;
export type HostFolder = Fits<typeof import("./folder"), typeof import("@context/bots/host/folder")>;
export type HostFolderAsks = Nothing<NeedsMore<typeof import("./folder"), typeof import("@context/bots/host/folder")>>;
