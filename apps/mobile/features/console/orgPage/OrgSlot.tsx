/** The Org chart page in the document slot (`?org=1`), or null when it is closed, for `BrowseDocument`. */

import { useState, type ReactNode } from "react";
import { Text } from "../../design/components/Text";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { useColors } from "../../design/theme";
import { OfficePane } from "../office/OfficePane";
import type { OfficeSelection } from "../office/officeModel";
import { useOrgLiveIO } from "../office/useOrgLiveIO";
import { OrgPage } from "./OrgPage";
import { useOrgRoute } from "./OrgRouteContext";

type OrgView = "chart" | "office";

/**
 * Drawn where a note would be, filling the slot as Agent Mail does: the tree stays beside it. Two views of the org
 * under one head (Dev2's Supa HQ, Dec 16, 2026): the chart, and the live office with its replay of past days.
 */
export function useOrgSlot(compact: boolean): ReactNode | null {
  const route = useOrgRoute();
  const [view, setView] = useState<OrgView>("chart");
  const [selected, setSelected] = useState<OfficeSelection | null>(null);
  const io = useOrgLiveIO(route?.open ? route.workspaceId : null);
  const colors = useColors();
  if (!route?.open) return null;
  const office =
    view !== "office" ? undefined : io === undefined ? (
      <Text variant="paneSub" style={{ color: colors.muted }} testID="org-office-unavailable">
        The live office is drawn for the workspace you are signed in to.
      </Text>
    ) : (
      <OfficePane io={io} selected={selected} onSelect={setSelected} />
    );
  return (
    <OrgPage
      key={route.workspaceId}
      workspaceId={route.workspaceId}
      {...(route.slug === undefined ? {} : { slug: route.slug })}
      compact={compact}
      onClose={route.closeOrg}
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
}
