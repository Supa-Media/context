import type { NeedsMore, Nothing } from "../needsMore";
export { computerStatus } from "../../computers/computersFormat";
export { agoLabel, timeLabel } from "../../files/mail/model";

type Fits<Host extends Contract, Contract> = Host;
export type HostStart = Fits<typeof import("./start"), typeof import("@context/bots/host/start")>;
export type HostStartAsks = Nothing<NeedsMore<typeof import("./start"), typeof import("@context/bots/host/start")>>;
