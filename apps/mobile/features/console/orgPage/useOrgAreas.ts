/**
 * The areas on the org chart, with their metrics: the Areas page's own reads (`AreasView.tsx`), so the two pages share
 * them. The Areas folder's front matter is one read, the metrics are worked out by the gateway (`askEveryReading`), and no read
 * is made per box. Only an area whose metric is no workspace metric's name has its own `metrics.csv` read.
 */
import { useCallback, useMemo } from "react";
import type { Listings } from "../files/data/useDataWorkspace";
import { useFolderReads } from "../files/data/useData";
import { areaReading, workspaceMetricFor } from "../files/folderPage/areas/areaMetric";
import { headlineOf, type Headline } from "../files/folderPage/areas/headline";
import { seatOf, type AreaNode, type Metric, type Seat } from "../files/folderPage/areas/seat";
import { useReadings } from "../files/folderPage/areas/useReadings";
import { trackedMetrics, useWorkspaceMetrics } from "../files/folderPage/areas/useWorkspaceMetrics";
import type { FolderPageHost } from "../files/folderPage/useFolderPage";
import { areasFolderNow } from "../files/jobIcons/jobFoldersNow";
import type { ListNote } from "../files/listBlock/model";
import type { Position } from "../settings/organization/projectAuthority";
import { areasByPosition, areasIn, type AreasByPosition } from "./orgAreas";

export interface OrgAreas extends AreasByPosition {
  /** One of an area's metrics as a box draws it. */
  readonly headline: (seat: Seat, metric: Metric) => Headline | null;
}

const NO_NOTES: readonly ListNote[] = [];

/** Areas as the metric hooks take them: a tree, here one level deep under a root that tracks nothing itself. */
function flat(root: string, areas: readonly Seat[]): AreaNode {
  return { seat: { ...seatOf(root, root, NO_NOTES), metrics: [] }, areas: areas.map((seat) => ({ seat, areas: [], files: [] })), files: [] };
}

/** Null until the areas have been read, or where the page has no folder to read them from. */
export function useOrgAreas(positions: readonly Position[], host: FolderPageHost | undefined, listings: Listings | undefined): OrgAreas | null {
  const root = areasFolderNow();
  const source = host?.source;
  const notes = useFolderReads(source, useMemo(() => [root], [root])).get(root) ?? null;
  const placed = useMemo(() => areasByPosition(positions, root, notes ?? NO_NOTES), [positions, root, notes]);
  const drawn = useMemo(() => areasIn(placed), [placed]);
  const tracked = useMemo(() => trackedMetrics(flat(root, drawn)), [root, drawn]);
  const { metrics: workspace } = useWorkspaceMetrics(source, listings, tracked, host?.workspaceId ?? null);
  const { known, metrics } = workspace;
  const sheets = useMemo(
    () => flat(root, drawn.filter((seat) => known && seat.metrics.some((metric) => workspaceMetricFor(metric.name, metrics) === null))),
    [root, drawn, known, metrics],
  );
  const readings = useReadings(sheets, notes ?? NO_NOTES, source?.readBody);
  const headline = useCallback(
    (seat: Seat, metric: Metric) => headlineOf({ ...seat, metrics: [metric] }, areaReading(metric, workspace, readings.get(seat.folder))),
    [workspace, readings],
  );
  return useMemo(() => (notes === null ? null : { ...placed, headline }), [notes, placed, headline]);
}
