/**
 * Every metric of a list of areas, as the Areas page's own reads give it (`AreasView.tsx`), so the page drawing them
 * shares those reads. The metrics are worked out by the gateway (`askEveryReading`), and no read is made per area: only
 * one whose metric is no workspace metric's name has its own `metrics.csv` read. The org chart draws from this
 * (`../areaChart.ts`).
 */

import { useCallback, useMemo } from "react";
import type { Metric } from "../../data/metricLines";
import { workspaceMetricFor } from "../../data/metrics";
import type { Listings } from "../../data/useDataWorkspace";
import type { ListNote } from "../../listBlock/model";
import type { AreaHeadlines } from "../areaChart";
import type { AreaNode, Seat } from "../areaSeat";
import type { FolderPageHost } from "../useFolderPage";
import { areaReading } from "./areaMetric";
import { headlineOf } from "./headline";
import { seatOf } from "./seat";
import { useReadings } from "./useReadings";
import { trackedMetrics, useWorkspaceMetrics } from "./useWorkspaceMetrics";

/** Areas as the metric hooks take them: a tree, here one level deep under a root that tracks nothing itself. */
function flat(root: string, areas: readonly Seat[]): AreaNode {
  return { seat: { ...seatOf(root, root, []), metrics: [] }, areas: areas.map((seat) => ({ seat, areas: [], files: [] })), files: [] };
}

export function useAreaHeadlines(root: string, areas: readonly Seat[], notes: readonly ListNote[], host: FolderPageHost | undefined, listings: Listings | undefined): AreaHeadlines {
  const source = host?.source;
  const tracked = useMemo(() => trackedMetrics(flat(root, areas)), [root, areas]);
  const { metrics: workspace } = useWorkspaceMetrics(source, listings, tracked, host?.workspaceId ?? null);
  const { known, metrics } = workspace;
  const sheets = useMemo(
    () => flat(root, areas.filter((seat) => known && seat.metrics.some((metric) => workspaceMetricFor(metric.name, metrics) === null))),
    [root, areas, known, metrics],
  );
  const readings = useReadings(sheets, notes, source?.readBody);
  const headline = useCallback(
    (seat: Seat, metric: Metric) => headlineOf({ ...seat, metrics: [metric] }, areaReading(metric, workspace, readings.get(seat.folder))),
    [workspace, readings],
  );
  return useMemo(() => ({ headline, metrics }), [headline, metrics]);
}
