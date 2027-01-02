export { AppChecks } from "../../files/folderPage/appHost/AppChecks";

type Fits<Host extends Contract, Contract> = Host;
export type HostChecks = Fits<typeof import("./checks"), typeof import("@context/bots/host/checks")>;
