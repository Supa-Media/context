/**
 * The workspace's metrics as the Areas page reads them: stage B's own
 * `useDataWorkspace` over the data folder (found by job), so an area's
 * reading is worked out by the engine the Data page uses, from the sheets
 * this reader can read, and kept nowhere but memory.
 *
 * Without the file browser's listings (a page drawn on its own) the data
 * folder is not listed, so there are no workspace metrics and every area
 * reads its own `metrics.csv`, as before.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../../placeholderData";
import type { Worked } from "../../data/workOut";
import { askEveryReading, metricsUrl, workedOf, type GatewayReading } from "./gatewayReadings";
import { keepReadings, keptReadings, readingKey, readingsEra } from "./keptReadings";
import { useReadAgain } from "./useReadAgain";
import type { FolderListSource } from "../../listBlock/model";
import { dataFolderNow } from "../../jobIcons/jobFoldersNow";
import { useDataWorkspace, type DataWorkspace, type Listings } from "../../data/useDataWorkspace";
import type { WorkspaceMetrics } from "./areaMetric";
import { metricKey } from "../../data/metricLines";
import type { AreaNode } from "../areaSeat";

/** Every metric an area in `tree` tracks, by `metricKey`: what the Areas and Bots pages draw. */
export function trackedMetrics(tree: AreaNode): Set<string> {
  const out = new Set<string>();
  const walk = (node: AreaNode) => {
    for (const metric of node.seat.metrics) {
      const key = metricKey(metric.name);
      if (key !== "") out.add(key);
    }
    for (const child of node.areas) walk(child);
  };
  walk(tree);
  return out;
}

const NO_LISTINGS: Listings = { listingOf: () => undefined, loadListing: () => {} };

/** Where the readings named come from: the gateway, while it answers; the browser, once it has not. */
type Asked = { readonly key: string; readonly round: number; readonly readings: ReadonlyMap<string, GatewayReading | null> | null; readonly failed: boolean };

/**
 * `only`: the metric names the page draws (`metricKey`), or null for every metric. A metric that reads only sheets is
 * worked out by the gateway (`gatewayReadings.ts`), so the page reads no sheet for it; one that counts notes is worked
 * out here, and so is every metric when `only` is null (the picker and builder), or when the gateway does not answer. `workspaceId` names the workspace the gateway is asked about.
 *
 * The gateway's last readings are drawn while new ones are asked for (`keptReadings.ts`), and asked for again while the
 * page stays open (`useReadAgain.ts`); an ask that does not come then leaves what is drawn.
 */
export function useWorkspaceMetrics(
  source: FolderListSource | undefined,
  listings: Listings | undefined,
  only: ReadonlySet<string> | null = null,
  workspaceId: string | null = null,
): { metrics: WorkspaceMetrics; ws: DataWorkspace } {
  const dataFolder = dataFolderNow();
  // One time per page opening: a reading's "1h ago" is said against it, as the Data page's are.
  const [now] = useState(() => Date.now());
  const usable = listings !== undefined && dataFolder !== "";
  const url = metricsUrl(MCP_ENDPOINT);
  const [asked, setAsked] = useState<Asked | null>(null);
  const gatewayOn = only !== null && workspaceId !== null && url !== null && asked?.failed !== true;
  const narrowed = useMemo(() => (only === null ? null : { names: only, keyOf: metricKey, elsewhere: gatewayOn }), [only, gatewayOn]);
  const ws = useDataWorkspace(dataFolder, usable ? source : undefined, usable ? listings : NO_LISTINGS, now, narrowed);

  // The gateway's readings for the metrics it works out, asked again when the metrics or their notes change.
  const paths = useMemo(() => ws.elsewhere.map((metric) => metric.path), [ws.elsewhere]);
  const key = `${workspaceId ?? ""}\n${ws.elsewhere.map(readingKey).join("\n")}`;
  const latest = useConsoleGrant();
  const grant = useRef(latest);
  grant.current = latest;
  const round = useReadAgain(gatewayOn && paths.length > 0);
  useEffect(() => {
    if (!gatewayOn || url === null || workspaceId === null || paths.length === 0) return;
    if (asked?.key === key && asked.round === round) return;
    let live = true;
    const era = readingsEra();
    const metrics = ws.elsewhere;
    const token = async (refresh: false | { rejected: string }) => (await grant.current({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken;
    void askEveryReading({ url, paths, token })
      .catch(() => null)
      .then((answer) => {
        if (answer !== null && answer !== "not_served") keepReadings(workspaceId, metrics, answer, era);
        if (!live) return;
        setAsked((was) => {
          if (answer !== null && answer !== "not_served") return { key, round, readings: answer, failed: false };
          return was?.key === key && was.readings !== null ? { ...was, round } : { key, round, readings: null, failed: true };
        });
      });
    return () => {
      live = false;
    };
    // `key` names exactly the paths asked and what each is worked out from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gatewayOn, key, round, url, workspaceId]);

  const fresh = asked !== null && asked.key === key ? asked.readings : null;
  const readings = useMemo(() => fresh ?? (gatewayOn ? keptReadings(workspaceId, ws.elsewhere) : null), [fresh, gatewayOn, workspaceId, ws.elsewhere]);
  const fromGateway = useMemo(() => {
    const worked = new Map<string, Worked>();
    const newest = new Map<string, number | null>();
    if (readings === null) return { worked, newest };
    for (const metric of ws.elsewhere) {
      if (!readings.has(metric.path)) continue;
      const reading = readings.get(metric.path) ?? null;
      worked.set(metric.path, workedOf(metric, reading));
      newest.set(metric.path, reading?.newest ?? null);
    }
    return { worked, newest };
  }, [readings, ws.elsewhere]);
  const waiting = gatewayOn && paths.length > 0 && fresh === null;

  const metrics = useMemo<WorkspaceMetrics>(
    () => ({
      metrics: ws.metrics,
      worked: fromGateway.worked.size === 0 ? ws.worked : new Map([...ws.worked, ...fromGateway.worked]),
      sources: ws.sources,
      sheets: ws.sheets,
      uses: ws.uses,
      settled: ws.settled && !waiting,
      known: !usable || ws.notes !== null,
      now,
      newest: fromGateway.newest,
    }),
    [ws.metrics, ws.worked, ws.sources, ws.sheets, ws.uses, ws.settled, ws.notes, usable, now, fromGateway, waiting],
  );
  return { metrics, ws };
}
