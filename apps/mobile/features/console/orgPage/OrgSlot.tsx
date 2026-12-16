/** The Org chart page in the document slot (`?org=1`), or null when it is closed, for `BrowseDocument`. */

import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { Text } from "../../design/components/Text";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { useColors } from "../../design/theme";
import { OfficePane } from "../office/OfficePane";
import type { OfficeSelection } from "../office/officeModel";
import { useOrgLiveIO } from "../office/useOrgLiveIO";
import { SeatSettingsPanel, type SeatSelection } from "../settings/organization/SeatSettingsPanel";
import { OrgPage } from "./OrgPage";
import { useOrgRoute } from "./OrgRouteContext";

type OrgView = "chart" | "office";

/**
 * Drawn where a note would be, filling the slot as Agent Mail does: the tree stays beside it. Two views of the org
 * under one head (Dev2's Supa HQ, Dec 16, 2026): the chart, and the live office with its replay of past days.
 * Pressing a seat on the chart, or a seat or figure in the office, opens the seat settings panel beside the page
 * (on a phone, in its place); a save redraws the chart.
 */
export function useOrgSlot(compact: boolean): ReactNode | null {
  const route = useOrgRoute();
  const [view, setView] = useState<OrgView>("chart");
  const [selected, setSelected] = useState<OfficeSelection | null>(null);
  const [panel, setPanel] = useState<SeatSelection | null>(null);
  const [revision, setRevision] = useState(0);
  const io = useOrgLiveIO(route?.open ? route.workspaceId : null);
  const colors = useColors();
  if (!route?.open) return null;
  const office =
    view !== "office" ? undefined : io === undefined ? (
      <Text variant="paneSub" style={{ color: colors.muted }} testID="org-office-unavailable">
        The live office is drawn for the workspace you are signed in to.
      </Text>
    ) : (
      <OfficePane
        io={io}
        selected={selected}
        onSelect={(next) => {
          setSelected(next);
          setPanel(next);
        }}
      />
    );
  const settings =
    panel === null || route.slug === undefined ? null : (
      <SeatSettingsPanel
        key={`${panel.kind}:${panel.id}`}
        context={{ id: route.workspaceId, slug: route.slug, role: route.role ?? "member" }}
        selection={panel}
        fill={compact}
        onClose={() => {
          setPanel(null);
          setSelected(null);
        }}
        onChanged={() => setRevision((n) => n + 1)}
      />
    );
  if (settings && compact) return settings;
  const page = (
    <OrgPage
      key={`${route.workspaceId}:${revision}`}
      workspaceId={route.workspaceId}
      {...(route.slug === undefined ? {} : { slug: route.slug })}
      compact={compact}
      onClose={route.closeOrg}
      onSeat={(position) => setPanel({ kind: "position", id: position.id })}
      title={view === "office" ? "Office" : "Org chart"}
      beside={
        <ViewSwitch<OrgView>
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
      {...(office === undefined ? {} : { view: office })}
    />
  );
  // One tree whether or not the panel is open: opening it beside the page must not remount the page, or the office
  // reloads on every press (Dev2, Dec 16).
  return (
    <View style={{ flex: 1, flexDirection: "row" }} testID={settings ? "org-with-seat-settings" : "org-slot"}>
      <View style={{ flex: 1, minWidth: 0 }}>{page}</View>
      {settings}
    </View>
  );
}
