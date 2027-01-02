import type { NeedsMore, Nothing } from "../needsMore";
export { chooseFiles } from "../../../engine/chooseFiles";

type Fits<Host extends Contract, Contract> = Host;
export type HostFiles = Fits<typeof import("./files"), typeof import("@context/mail/host/files")>;
export type HostFilesAsks = Nothing<NeedsMore<typeof import("./files"), typeof import("@context/mail/host/files")>>;
