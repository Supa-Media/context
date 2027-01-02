import type { NeedsMore, Nothing } from "../needsMore";
export { AppChecks } from "../../files/folderPage/appHost/AppChecks";

type Fits<Host extends Contract, Contract> = Host;
export type HostChecks = Fits<typeof import("./checks"), typeof import("@context/bots/host/checks")>;
export type HostChecksAsks = Nothing<NeedsMore<typeof import("./checks"), typeof import("@context/bots/host/checks")>>;
