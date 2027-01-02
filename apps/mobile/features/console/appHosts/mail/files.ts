export { chooseFiles } from "../../../engine/chooseFiles";

type Fits<Host extends Contract, Contract> = Host;
export type HostFiles = Fits<typeof import("./files"), typeof import("@context/mail/host/files")>;
