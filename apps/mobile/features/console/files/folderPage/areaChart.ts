/**
 * What an org chart is handed to draw the areas under a position: which areas there are, how each one's metric stands,
 * and the marks the Areas page draws a metric with, so the two pages never differ. Organization names it and
 * `areaChartHere.ts` fills it; with nothing handed in the chart draws positions alone.
 */

import type { ComponentType } from "react";
import type { Headline } from "../data/headline";
import type { Metric } from "../data/metricLines";
import type { MetricNote } from "../data/metrics";
import type { Listings } from "../data/useDataWorkspace";
import type { ListNote } from "../listBlock/model";
import type { AreaReader, Seat } from "./areaSeat";
import type { FolderPageHost } from "./useFolderPage";

export interface AreaHeadlines {
  /** One of an area's metrics as a box draws it. */
  readonly headline: (seat: Seat, metric: Metric) => Headline | null;
  /** Every metric note of the workspace, for what an area's metric is worked out from. */
  readonly metrics: readonly MetricNote[];
}

export interface AreaChart extends AreaReader {
  /** The readings of `areas`' metrics, read once for all of them. */
  readonly useHeadlines: (root: string, areas: readonly Seat[], notes: readonly ListNote[], host: FolderPageHost | undefined, listings: Listings | undefined) => AreaHeadlines;
  readonly Metric: ComponentType<{ headline: Headline; wholeName?: boolean; small?: boolean }>;
  /** A metric in words, for a screen reader. */
  readonly metricWords: (headline: Headline) => string;
  /** How far the whole workspace's metric has come. */
  readonly Bar: ComponentType<{ headline: Headline; target: string | null }>;
}
