import type { NeedsMore, Nothing } from "../needsMore";
export { ChartColumn, ChartRow, ChartSub } from "../../files/folderPage/ChartLines";
export { InlineField, makeInlineStyles } from "../../files/folderPage/InlineField";
export { AppChecks } from "../../files/folderPage/appHost/AppChecks";
export { appItems } from "../../files/folderPage/appHost/appItems";
export { stopsRead } from "../../files/folderPage/appHost/stopsRead";
export { useFolds } from "../../files/folderPage/foldMemory";
export { areaTitle } from "../../files/folderPage/noteLines";
export { KEY_WIDTH, Row } from "../../files/folderPage/panelFields";
export { comparePriority, priorityWord } from "../../files/folderPage/taskProps";
type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostPage = Fits<typeof import("./page"), typeof import("@context/organization/host/page")>;
export type HostPageAsks = Nothing<NeedsMore<typeof import("./page"), typeof import("@context/organization/host/page")>>;
