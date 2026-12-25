/**
 * The pages of the data folder, drawn in place of a folder's listing: the
 * Data page for the folder doing the Data job (board 01), a source's own page
 * for each folder in it (07, 09, 10), and the metrics folder's page (11).
 * Which folder is which is decided by job (`dataFolderNow`), never by name.
 *
 * Writes go through the console's own create (`TaskHost.io`), so they are a
 * writer's notes like any other, saved, listed and undone the same way; the
 * buttons are absent for someone who may not write.
 */

import { useMemo, useState } from "react";
import { View } from "react-native";
import { writeClipboard } from "../../../design/clipboard";
import { EmptyState } from "../../../design/components/EmptyState";
import { Loading } from "../../../design/components/Loading";
import { dataFolderNow } from "../jobIcons/jobFoldersNow";
import type { FolderPageHost } from "../folderPage/useFolderPage";
import { PanelBeside } from "../folderPage/panel/PanelBeside";
import type { RowNesting } from "../NestedRows";
import { ABOUT_NOTE, baseName } from "../paths";
import { sheetRowsEndpoint } from "../sheet/SheetSources";
import { DataPage, metricViews, type DataActions } from "./DataPage";
import { MetricPanel } from "./MetricPanel";
import { MetricsPage } from "./MetricsPage";
import { PushKeys } from "./PushKeys";
import { SourcePage } from "./SourcePage";
import { useSourceNotes } from "./sourceNotes";
import { dataPageKind, metricsFolderOf, sourceAt } from "./sources";
import { useSheets } from "./useData";
import { useDataMaking } from "./useDataMaking";
import { useDataWorkspace } from "./useDataWorkspace";

/** The board's column on a wide page: 820, centred on the note's, as the Areas list widens past it. */
export const DATA_PAGE_WIDTH = 820;

/** The metric side panel's width on a desktop (the Areas panel's, 360). */
export const METRIC_PANEL_WIDTH = 360;

export { isDataPage } from "./isDataPage";

export function DataFolderPage({
  folder,
  host,
  nesting,
  compact,
  pageWidth,
  onSelect,
  onMore,
}: {
  folder: string;
  host: FolderPageHost;
  nesting: RowNesting;
  compact: boolean;
  pageWidth: number;
  onSelect: (path: string) => boolean | void;
  /** The folder's own menu, for a source page's ⋯. */
  onMore?: (anchor: { x: number; y: number }) => void;
}) {
  const dataFolder = dataFolderNow();
  const kind = dataPageKind(folder, dataFolder);
  const [now] = useState(() => Date.now());
  const ws = useDataWorkspace(dataFolder, host.source, nesting, now);
  const metricsFolder = metricsFolderOf(dataFolder);
  const open = (path: string) => void onSelect(path);
  const making = useDataMaking({ host, listings: nesting, ws, compact, open });
  const { mayKey } = making;
  const own = useSourceNotes(ws.notesRead, kind === "source" ? `${folder}/${ABOUT_NOTE}` : null);
  const actions: DataActions = {
    ...(making.connect === undefined ? {} : { connect: making.connect }),
    ...(making.newMetric === undefined ? {} : { newMetric: making.newMetric }),
  };
  const newMetric = making.newMetric;

  const metrics = metricViews(ws);
  // The desktop side panel: a metric row's press shows its panel; a second press on the same row opens its note.
  const [peek, setPeek] = useState<string | null>(null);
  const beside = !compact && kind === "data";
  const pickMetric = (path: string) => {
    if (!beside) {
      open(path);
      return;
    }
    if (peek === path) open(path);
    else setPeek(path);
  };
  const peeked = peek === null ? undefined : metrics.find((metric) => metric.path === peek);
  const readingsPath = `${metricsFolder}/readings.csv`;
  const hasReadings = nesting.listingOf(metricsFolder)?.entries.some((entry) => entry.path === readingsPath) === true;
  const readings = useSheets(host.source.readBody, useMemo(() => new Map(hasReadings && kind === "metrics" ? [[readingsPath, 0]] : []), [hasReadings, kind, readingsPath]));

  let page = null;
  if (kind === "data") {
    page = (
      <DataPage
        folder={folder}
        compact={compact}
        ws={ws}
        now={now}
        actions={actions}
        sync={making.syncOf}
        onOpen={open}
        onMetric={pickMetric}
        selected={peeked?.path ?? null}
      />
    );
  } else if (kind === "metrics") {
    page = (
      <MetricsPage
        title={folder.slice(folder.lastIndexOf("/") + 1)}
        metrics={metrics}
        readings={hasReadings ? { path: readingsPath, sheet: readings.get(readingsPath) ?? null } : null}
        compact={compact}
        now={now}
        {...(newMetric === undefined ? {} : { newMetric })}
        onOpen={open}
      />
    );
  } else if (kind === "source" && (own.state === "loading" || own.state === "failed")) {
    // What kind of source this is comes from its about.md: nothing of it is drawn, or claimed, before that is read.
    const name = baseName(folder);
    page =
      own.state === "loading" ? (
        <Loading words={`Loading ${name}`} place="pane" testID="data-source-loading" />
      ) : (
        <View testID="data-source-failed">
          <EmptyState level={1} headline={`Couldn't load ${name}`} action={{ label: "Try again", onPress: own.retry, testID: "data-source-retry" }} />
        </View>
      );
  } else if (kind === "source") {
    const source = ws.sources.find((each) => each.folder === folder) ?? sourceAt(folder, nesting.listingOf, ws.notes ?? []);
    const first = source.datasets.find((dataset) => !dataset.computed);
    const firstSheet = first === undefined ? null : (ws.sheets.get(first.path) ?? null);
    const push = source.kind === "push";
    const app = source.kind === "cloudflare" || source.kind === "stripe" || source.kind === "shopify" || source.kind === "posthog" || source.kind === "github" ? source.kind : null;
    page = (
      <SourcePage
        source={source}
        sheets={ws.sheets}
        metrics={metrics.filter((metric) => metric.reads.includes(source.folder))}
        compact={compact}
        now={now}
        settings={own.state === "ready"}
        {...(source.kind === "fetch" || source.kind === "usage" || source.kind === "mail" || app !== null ? { sync: making.syncOf(source.folder) ?? {} } : {})}
        endpoint={sheetRowsEndpoint()}
        actions={{
          ...((source.kind === "fetch" || source.kind === "usage" || source.kind === "mail") && making.syncNow !== undefined ? { syncNow: () => making.syncNow?.(source) } : {}),
          ...(app !== null && making.reconnect !== undefined && (app !== "github" || making.githubRepos !== undefined) ? { reconnect: () => making.reconnect?.(app) } : {}),
          ...(app === "github" && making.githubRepos !== undefined ? { repositories: making.githubRepos } : {}),
          ...(app !== null && making.disconnect !== undefined ? { disconnect: () => making.disconnect?.(app) } : {}),
          ...(push && mayKey && first !== undefined
            ? { newKey: () => making.openKey(first.path, (firstSheet?.columns ?? []).map((c) => c.name)) }
            : {}),
          ...(onMore === undefined ? {} : { more: onMore }),
          copy: (text) => void writeClipboard(text),
        }}
        {...(push && mayKey && making.workspaceId !== null && first !== undefined
          ? { keys: <PushKeys workspaceId={making.workspaceId} path={first.path} now={now} /> }
          : {})}
        onOpen={open}
      />
    );
  }
  // The page's column is 820 at most, centred; a side panel's room is PanelBeside's own layout.
  const panel =
    beside && peeked !== undefined
      ? () => <MetricPanel metric={peeked} onOpen={open} onClose={() => setPeek(null)} />
      : null;
  return (
    <PanelBeside panel={panel} pageWidth={pageWidth} wide={false} panelWidth={METRIC_PANEL_WIDTH} flush style={{ flexGrow: 1, width: "100%" }}>
      <View style={compact ? { width: "100%" } : { width: "100%", maxWidth: DATA_PAGE_WIDTH, alignSelf: "center" }}>
        {page}
        {making.dialogs}
      </View>
    </PanelBeside>
  );
}
