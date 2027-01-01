import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { CloseButton } from "../../../design/components/CloseButton";
import { Button } from "../../../design/components/Button";
import { EmptyState } from "../../../design/components/EmptyState";
import { PageTitle } from "../../../design/components/PageTitle";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { space } from "../../../design/tokens";
import type { Listings } from "../../files/data/useDataWorkspace";
import type { FolderPageHost } from "../../files/folderPage/useFolderPage";
import { areasFolderNow } from "../../files/jobIcons/jobFoldersNow";
import type { ListNote } from "../../files/listBlock/model";
import type { Position } from "../settings/projectAuthority";
import { OrgChartTree } from "./OrgChartTree";
import { seatCounts } from "./orgTree";
import { useAreasOn } from "../../plugins/areasOn";
import { useAreaNotes } from "./useAreaNotes";
import { useOrgAreas, type OrgAreas } from "./useOrgAreas";
import { useOrgChart, type OrgChartState } from "./useOrgChart";

/**
 * The Org chart page (`?org=1`, Supa HQ part 1, Dev2 2026-12-16): drawn where a note would be, filling the slot as
 * Agent Mail does, the tree beside it. Read-only for now: it reads the workspace's positions through the project
 * authority door's `chart` and draws them (`OrgChartTree`); the position notes in `organization/` stay the storage.
 *
 * Pressing a seat selects it. `onSeat` is the hook for what else a press does (the seat and bot settings panel);
 * `beside` is drawn on the head's right, before Close, for the view switch (Chart | Office); `view`, when given, is
 * drawn instead of the chart (the live office, `OrgViews.tsx`), under the same head.
 */
export function OrgPage({
  workspaceId,
  slug,
  compact,
  onClose,
  onSeat,
  beside,
  view,
  title = "Org chart",
  state: given,
  areas,
  host,
  listings,
  onArea,
}: {
  workspaceId: string;
  slug?: string;
  compact: boolean;
  /** Absent where the page can't be closed: the organization folder's own page. */
  onClose?: () => void;
  onSeat?: (position: Position) => void;
  beside?: ReactNode;
  /** Drawn in place of the chart, under the same head: another view of the org. */
  view?: ReactNode;
  /** The page's title: the view's name. */
  title?: string;
  /** The chart as already read, for a fixture or a test; the page reads it itself when absent. */
  state?: OrgChartState;
  /** The areas as already read, for a fixture or a test, beside `state`. */
  areas?: OrgAreas;
  /** Where the areas and their metrics are read from (`useOrgAreas`); absent, the chart draws positions alone. */
  host?: FolderPageHost;
  listings?: Listings;
  /** Opens an area's own page. */
  onArea?: (folder: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const read = useOrgChart(workspaceId, given === undefined ? slug : undefined);
  const chart = given ?? read.state;
  // Read beside the positions, not after them, and the chart waits for both, so no box grows once it is drawn.
  const root = areasFolderNow();
  const areasOn = useAreasOn();
  const notes = useAreaNotes(areasOn === true && areas === undefined && view === undefined ? host?.source : undefined, root);
  const state: OrgChartState = chart.kind === "ready" && (notes.kind === "loading" || (areasOn === "pending" && areas === undefined && view === undefined)) ? { kind: "loading" } : chart;
  const [selected, setSelected] = useState<string | null>(null);
  const press = (position: Position) => {
    setSelected(position.id);
    onSeat?.(position);
  };
  const close = onClose === undefined ? null : (
    <CloseButton onPress={onClose} label="Close the org chart" touch={compact} testID="org-close" />
  );
  const counts = chart.kind === "ready" ? seatCounts(chart.positions) : null;
  return (
    <View style={[styles.page, compact && styles.pagePhone]} testID="org-page">
      <View style={styles.top}>
        <View style={styles.head}>
          <View style={styles.headText}>
            <PageTitle compact={compact}>{title}</PageTitle>
          </View>
          <View style={styles.headSide}>
            {beside}
            {close}
          </View>
        </View>
        {counts !== null && counts.seats > 0 ? (
          <Text variant="paneSub" style={styles.muted} testID="org-counts">
            {counts.seats === 1 ? "1 seat" : `${counts.seats} seats`}
            {counts.vacant > 0 ? `, ${counts.vacant} vacant` : ""}. From the position notes in organization/.
          </Text>
        ) : null}
      </View>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        {view ?? (
          <Body
            state={state}
            onRetry={read.reload}
            chart={(positions) => {
              const drawn = { positions, compact, selected, onSeat: press, workspaceId, ...(onArea === undefined ? {} : { onArea }) };
              if (areas !== undefined) return <OrgChartTree {...drawn} areas={areas} />;
              return (
                <>
                  {notes.kind === "failed" ? (
                    <Text variant="paneSub" style={[styles.failure, styles.areasFailed]} testID="org-areas-failed">
                      The areas could not be read just now, so this chart shows positions alone.
                    </Text>
                  ) : null}
                  <LiveChart {...drawn} root={root} notes={notes.kind === "ready" ? notes.notes : null} host={host} listings={listings} />
                </>
              );
            }}
          />
        )}
      </ScrollView>
    </View>
  );
}

/** The chart with its areas and metrics read as it opens. */
function LiveChart({ root, notes, host, listings, ...chart }: ComponentProps<typeof OrgChartTree> & { root: string; notes: readonly ListNote[] | null; host: FolderPageHost | undefined; listings: Listings | undefined }) {
  return <OrgChartTree {...chart} areas={useOrgAreas(chart.positions, root, notes, host, listings)} />;
}

function Body({ state, onRetry, chart }: { state: OrgChartState; onRetry: () => void; chart: (positions: readonly Position[]) => ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  // Loading stays quiet, then says what is happening after about a second (guide section 7).
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (state.kind !== "loading") return setSlow(false);
    const timer = setTimeout(() => setSlow(true), 1000);
    return () => clearTimeout(timer);
  }, [state.kind]);
  if (state.kind === "loading")
    return slow ? (
      <Text variant="paneSub" style={styles.muted} testID="org-loading">
        Reading the chart…
      </Text>
    ) : null;
  if (state.kind === "failed")
    return (
      <View style={styles.failed} testID="org-failed">
        <Text variant="paneSub" style={styles.failure}>
          {state.said}
        </Text>
        <View>
          <Button label="Try again" onPress={onRetry} testID="org-retry" />
        </View>
      </View>
    );
  if (state.positions.length === 0)
    return (
      <View style={styles.empty}>
        <EmptyState
          icon="people"
          headline="No positions yet"
          detail="A position is a folder in organization/positions/ whose about.md gives its title, who holds it and whom it reports to."
          testID="org-empty"
        />
      </View>
    );
  return chart(state.positions);
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, minHeight: 0, paddingTop: space.x8, paddingHorizontal: space.x8, gap: space.x8 },
    empty: { flexGrow: 1, justifyContent: "center" },
    pagePhone: { paddingTop: space.x2, paddingHorizontal: space.x4, gap: space.x4 },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x4 },
    top: { gap: space.x2 },
    headText: { flex: 1, minWidth: 0 },
    headSide: { flexDirection: "row", alignItems: "center", gap: space.x4 },
    muted: { color: colors.muted },
    scroll: { flex: 1, minHeight: 0 },
    body: { flexGrow: 1, paddingBottom: space.x8 },
    failed: { gap: space.x3, alignItems: "flex-start" },
    areasFailed: { marginBottom: space.x4 },
    failure: { color: colors.critText },
  });
