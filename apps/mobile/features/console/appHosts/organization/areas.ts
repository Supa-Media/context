import type { NeedsMore, Nothing } from "../needsMore";
export type { AreaChart, AreaHeadlines } from "../../files/folderPage/areaChart";
export { AREA_CHART } from "../../files/folderPage/areaChartHere";
export { AREA_KEY, MODES, MODE_TIPS } from "../../files/folderPage/areaSeat";
export type { AreaReader, Mode, Seat, SeatEdit } from "../../files/folderPage/areaSeat";
export { AREAS } from "../../files/folderPage/areasHere";

type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostAreas = Fits<typeof import("./areas"), typeof import("@context/organization/host/areas")>;
export type HostAreasAsks = Nothing<NeedsMore<typeof import("./areas"), typeof import("@context/organization/host/areas")>>;
