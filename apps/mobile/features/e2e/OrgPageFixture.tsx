import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { densityFor } from "../app/frame";
import { AsideStrip } from "../console/aside/AsideStrip";
import { OrgPage } from "../console/orgPage/OrgPage";
import { OrgRouteProvider, type OrgRoute } from "../console/orgPage/OrgRouteContext";
import type { OrgChartState } from "../console/orgPage/useOrgChart";
import type { Position } from "../console/settings/organization/projectAuthority";
import { ViewSwitch } from "../design/components/ViewSwitch";
import { useColors } from "../design/theme";
import { OfficePane } from "../console/office/OfficePane";
import { OFFICE_FIXTURE_IO, OFFICE_NOW, OFFICE_PEOPLE, OFFICE_PLACE } from "./OfficeFixture";

/**
 * `screen=org-page`: the Org chart page beside the right rail's org chart button, on a made-up company shaped like
 * the Supa HQ mockup's: a top seat, four leads with their own reports, bots and people, two empty seats and one
 * title long enough to find out whether a box overflows. `at=empty`, `at=failed` and `at=loading` draw those states;
 * `at=office` draws the Office view under the same head (the switch works both ways).
 * Nothing here reaches a gateway.
 */
const seat = (n: number, title: string, parent: number | null, actor: string | null, kind = "bot"): Position => ({
  id: `pos-${n}`,
  title,
  parent: parent === null ? null : `pos-${parent}`,
  actor,
  kind,
  areas: [],
});

export const ORG_FIXTURE: Position[] = [
  seat(1, "Chief executive", null, "@ada", "human"),
  seat(2, "Head of product", 1, "@grace", "human"),
  seat(3, "Head of operations", 1, "@lin", "human"),
  seat(4, "Devops lead", 1, "Ledger"),
  seat(5, "Growth lead", 1, null),
  seat(6, "Product lead", 2, "Scout"),
  seat(7, "Design lead", 6, "Quill"),
  seat(8, "Capabilities, search and agent parity lead", 6, "Tally"),
  seat(9, "Tex quality lead", 6, null),
  seat(10, "Software engineer", 2, "Pipeline"),
  seat(11, "Executive assistant to the chief executive", 1, "Harbor"),
  seat(12, "Filings lead", 3, "Harbor"),
  seat(13, "Bookkeeping", 3, "Wren"),
  seat(14, "Incident watch", 4, "Juno"),
  seat(15, "Socials", 5, "Nora"),
];

function stateFor(at: string | undefined): OrgChartState {
  if (at === "empty") return { kind: "ready", positions: [], version: 0 };
  if (at === "failed") return { kind: "failed", said: "Ask a workspace owner or eligible reviewer for access." };
  if (at === "loading") return { kind: "loading" };
  return { kind: "ready", positions: ORG_FIXTURE, version: 4 };
}

export function OrgPageFixture({ at }: { at?: string } = {}) {
  const colors = useColors();
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const [open, setOpen] = useState(true);
  const [view, setView] = useState<"chart" | "office">(at === "office" ? "office" : "chart");
  const route: OrgRoute = {
    open,
    workspaceId: "w-fixture",
    openOrg: () => setOpen(true),
    closeOrg: () => setOpen(false),
    toggle: () => setOpen((now) => !now),
  };
  return (
    <OrgRouteProvider value={route}>
      <View style={[styles.frame, { backgroundColor: colors.pageSurface }]}>
        <View style={styles.page}>
          {open ? (
            <OrgPage
              workspaceId="w-fixture"
              compact={compact}
              onClose={route.closeOrg}
              state={stateFor(at)}
              title={view === "office" ? "Office" : "Org chart"}
              beside={
                <ViewSwitch<"chart" | "office">
                  options={[
                    { value: "chart", label: "Chart" },
                    { value: "office", label: "Office" },
                  ]}
                  value={view}
                  onChange={setView}
                  label="Show the org as"
                  testID="org-view"
                />
              }
              {...(view === "office" ? { view: <OfficePane io={OFFICE_FIXTURE_IO} onSelect={() => {}} now={() => OFFICE_NOW} people={OFFICE_PEOPLE} place={OFFICE_PLACE} /> } : {})}
            />
          ) : null}
        </View>
        {compact ? null : <AsideStrip tabs={["meetings", "tex"]} showing="meetings" recording={false} onUnfold={() => {}} />}
      </View>
    </OrgRouteProvider>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, flexDirection: "row", minHeight: "100%" },
  page: { flex: 1, minWidth: 0 },
});
