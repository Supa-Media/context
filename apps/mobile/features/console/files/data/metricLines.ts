/**
 * How a note's `metrics:` lines name a metric and its target. The data pages, the areas and the org chart all read and
 * write a metric through this. The gateway tells bots of the same lines through `metricOfLine`, beside it there.
 */

export { metricKey, metricLine, metricsOf, parseMetric, type Metric } from "@context/shared/src/areaLines.cjs";
