/**
 * How a note's `metrics:` lines name a metric and its target. The data pages, the areas and the org chart all read and
 * write a metric through this; the gateway reads the same rules when it tells a bot of an area.
 */

export { metricKey, metricLine, metricsOf, parseMetric, type Metric } from "@context/shared/src/areaLines.cjs";
