import type { NeedsMore, Nothing } from "../needsMore";
export { Trend } from "../../files/data/Trend";
export type { Headline } from "../../files/data/headline";
export { metricKey, metricLine, metricsOf } from "../../files/data/metricLines";
export type { Metric } from "../../files/data/metricLines";
export { metricOf, parse, workspaceMetricFor } from "../../files/data/metrics";
export type { MetricNote } from "../../files/data/metrics";
export { leadingNumber, splitTarget } from "../../files/data/targets";
export { hitStrips } from "../../files/data/trendPoints";
export { alongOf, progressOf } from "../../files/data/verdict";

/** What Organization reads that is optional, so `Fits` alone would let the console rename it. */
export type ReadByOrganization = Pick<import("../../files/data/metrics").MetricNote, "short"> & Pick<import("../../files/data/metricLines").Metric, "proposed">;

type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostData = Fits<typeof import("./data"), typeof import("@context/organization/host/data")>;
export type HostDataAsks = Nothing<NeedsMore<typeof import("./data"), typeof import("@context/organization/host/data")>>;
