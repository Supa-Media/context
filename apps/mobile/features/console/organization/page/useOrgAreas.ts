/**
 * The areas on the org chart, with their metrics. The Areas app is handed in (`areaChart.ts`): it says which folders are
 * areas and reads their metrics as its own page does, so the two pages share those reads. The areas' notes are one read
 * (`useAreaNotes.ts`).
 */
import { useMemo } from "react";
import type { Metric } from "../../files/data/metricLines";
import type { MetricNote } from "../../files/data/metrics";
import type { Listings } from "../../files/data/useDataWorkspace";
import type { Headline } from "../../files/data/headline";
import type { AreaChart, AreaHeadlines } from "../../files/folderPage/areaChart";
import { AREA_CHART } from "../../files/folderPage/areaChartHere";
import type { Seat } from "../../files/folderPage/areaSeat";
import type { FolderPageHost } from "../../files/folderPage/useFolderPage";
import type { ListNote } from "../../files/listBlock/model";
import type { Position } from "../settings/projectAuthority";
import { areasByPosition, areasIn, type AreasByPosition } from "./orgAreas";

export interface OrgAreas extends AreasByPosition, Pick<AreaChart, "Metric" | "metricWords" | "Bar"> {
  /** One of an area's metrics as a box draws it. */
  readonly headline: (seat: Seat, metric: Metric) => Headline | null;
  /** Every metric note of the workspace, for what an area's metric is worked out from; absent in a fixture. */
  readonly metrics?: readonly MetricNote[];
}

const NO_NOTES: readonly ListNote[] = [];
const NONE: AreaHeadlines = { headline: () => null, metrics: [] };
const useNone = (): AreaHeadlines => NONE;

/** Null where there are no areas to draw: `notes` could not be read, or there is no Areas app. `app` never changes while a page is open. */
export function useOrgAreas(positions: readonly Position[], root: string, notes: readonly ListNote[] | null, host: FolderPageHost | undefined, listings: Listings | undefined, app: AreaChart | null = AREA_CHART): OrgAreas | null {
  const placed = useMemo(() => areasByPosition(positions, root, notes ?? NO_NOTES, app), [positions, root, notes, app]);
  const drawn = useMemo(() => areasIn(placed), [placed]);
  const useHeadlines = app?.useHeadlines ?? useNone;
  const { headline, metrics } = useHeadlines(root, drawn, notes ?? NO_NOTES, host, listings);
  return useMemo(() => (notes === null || app === null ? null : { ...placed, headline, metrics, Metric: app.Metric, metricWords: app.metricWords, Bar: app.Bar }), [notes, app, placed, headline, metrics]);
}
