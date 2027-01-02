import type { NeedsMore, Nothing } from "../needsMore";
export { useBotHookList, useBotHookSaves } from "../../botServer/useBotHooks";
export { MCP_ENDPOINT } from "../../placeholderData";
export type { Machine } from "../../../tex/page/texMachineTypes";

type Fits<Host extends Contract, Contract> = Host;
export type HostServer = Fits<typeof import("./server"), typeof import("@context/bots/host/server")>;
export type HostServerAsks = Nothing<NeedsMore<typeof import("./server"), typeof import("@context/bots/host/server")>>;
