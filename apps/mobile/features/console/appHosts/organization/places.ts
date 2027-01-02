import type { NeedsMore, Nothing } from "../needsMore";
export { useOptionalConsoleData } from "../../ConsoleDataContext";
export { useMailRoute } from "../../appDoors/mail/route";
export { cloudContext } from "../../cloudId";
export { toFileError } from "../../files/browser/errors";
export { areasFolderNow, projectsFolderNow } from "../../files/jobIcons/jobFoldersNow";
export { ABOUT_NOTE, baseName, folderLabel } from "../../files/paths";
export { useAreasOn } from "../../plugins/areasOn";
export { useBotsOn } from "../../plugins/botsOn";
export { selectedContext } from "../../types";
type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostPlaces = Fits<typeof import("./places"), typeof import("@context/organization/host/places")>;
export type HostPlacesAsks = Nothing<NeedsMore<typeof import("./places"), typeof import("@context/organization/host/places")>>;
