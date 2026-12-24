/** The org's Office and Chart, with the side panel beside them: in the organization folder, or at `?org=1`. */

import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { View } from "react-native";
import { Text } from "../../design/components/Text";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { useColors } from "../../design/theme";
import type { Listings } from "../files/data/useDataWorkspace";
import type { FolderPageHost } from "../files/folderPage/useFolderPage";
import { OfficePane } from "../office/OfficePane";
import type { OfficeSelection, OrgLiveSnapshot } from "../office/officeModel";
import { useOrgLiveIO } from "../office/useOrgLiveIO";
import { OrgPage } from "./OrgPage";
import { useOrgRoute } from "./OrgRouteContext";
import { seatReads } from "../settings/organization/useSeatSettings";
import { OrgSidePanel } from "./OrgSidePanel";
import { usePeopleNames } from "./peopleNames";

export type OrgView = "office" | "chart";

/**
 * Drawn where a note would be, the tree beside it. Two views of the org under one head (Dev2's Supa HQ, Dec 16, 2026):
 * the live office with its replay of past days, and the chart. Pressing anyone in the office, or a seat on the chart,
 * opens their side panel beside the page (on a phone, in its place), with no reload: the page stays mounted and only
 * the panel changes (`OrgSidePanel`).
 *
 * `extra` adds views of the folder's own (its positions editor, its files) to the same switch; when one of those is
 * picked it is drawn in place of the office and the chart.
 */
export function OrgViews({
  workspaceId,
  slug,
  role,
  compact,
  host,
  listings,
  onSelect,
  onClose,
  view,
  onView,
  extra = [],
  content,
}: {
  workspaceId: string;
  slug?: string;
  role?: string;
  compact: boolean;
  /** The folder page's host, so a bot's panel is the Bots page's own; the chart reads its areas through it too. */
  host?: FolderPageHost;
  /** The file browser's listings, which find the metrics the chart's areas track. */
  listings?: Listings;
  onSelect?: (path: string) => void;
  /** Close, where the page can be closed (`?org=1`); in the folder there is nothing to close. */
  onClose?: () => void;
  view: string;
  onView: (view: string) => void;
  extra?: readonly { value: string; label: string }[];
  /** What an `extra` view draws, when one is picked. */
  content?: ReactNode;
}) {
  const [selected, setSelected] = useState<OfficeSelection | null>(null);
  const [snapshot, setSnapshot] = useState<OrgLiveSnapshot | null>(null);
  const [revision, setRevision] = useState(0);
  const kept = useRef(seatReads()).current;
  const io = useOrgLiveIO(workspaceId);
  const people = usePeopleNames();
  const colors = useColors();
  const ours = view === "office" || view === "chart";
  const office = !ours
    ? content
    : view !== "office" ? undefined : io === undefined ? (
      <Text variant="paneSub" style={{ color: colors.muted }} testID="org-office-unavailable">
        The live office is drawn for the workspace you are signed in to.
      </Text>
    ) : (
      <OfficePane io={io} selected={selected} onSelect={setSelected} onSnapshot={setSnapshot} />
    );
  const panel =
    selected === null || slug === undefined || !ours ? null : (
      <OrgSidePanel
        key={`${selected.kind}:${selected.id}`}
        context={{ id: workspaceId, slug, role: role ?? "member" }}
        selection={selected}
        snapshot={view === "office" ? snapshot : null}
        people={people}
        {...(host === undefined ? {} : { host })}
        {...(onSelect === undefined ? {} : { onSelect })}
        onPick={setSelected}
        kept={kept}
        fill={compact}
        onClose={() => setSelected(null)}
        onChanged={() => setRevision((n) => n + 1)}
      />
    );
  if (panel && compact) return panel;
  const page = (
    <OrgPage
      key={`${workspaceId}:${revision}`}
      workspaceId={workspaceId}
      {...(slug === undefined ? {} : { slug })}
      compact={compact}
      {...(onClose === undefined ? {} : { onClose })}
      {...(host === undefined ? {} : { host })}
      {...(listings === undefined ? {} : { listings })}
      {...(onSelect === undefined ? {} : { onArea: onSelect })}
      onSeat={(position) => setSelected({ kind: "position", id: position.id })}
      title={view === "office" ? "Office" : view === "chart" ? "Org chart" : "Organization"}
      beside={
        <ViewSwitch<string>
          options={[{ value: "office", label: "Office" }, { value: "chart", label: "Chart" }, ...extra]}
          value={view}
          onChange={onView}
          label="Show the org as"
          testID="org-view"
          optionTestID={(value) => `org-view-${value}`}
        />
      }
      {...(office === undefined ? {} : { view: office })}
    />
  );
  // One tree whether or not the panel is open: opening it beside the page must not remount the page, or the office
  // reloads on every press (Dev2, Dec 16).
  return (
    <View style={{ flex: 1, flexDirection: "row" }} testID={panel ? "org-with-seat-settings" : "org-slot"}>
      <View style={{ flex: 1, minWidth: 0 }}>{page}</View>
      {panel}
    </View>
  );
}

/** The Org page at `?org=1`, or null when it is closed, for `BrowseDocument`. */
export function useOrgSlot(compact: boolean, reads: Pick<ComponentProps<typeof OrgViews>, "host" | "listings" | "onSelect"> = {}): ReactNode | null {
  const route = useOrgRoute();
  const [view, setView] = useState("office");
  if (!route?.open) return null;
  const { onSelect } = reads;
  return (
    <OrgViews
      workspaceId={route.workspaceId}
      {...(route.slug === undefined ? {} : { slug: route.slug })}
      {...(route.role === undefined ? {} : { role: route.role })}
      compact={compact}
      {...reads}
      // An area already selected under the chart moves no selection, so nothing else would close it (`leaveFullPage.ts`).
      {...(onSelect === undefined ? {} : { onSelect: (path: string) => (onSelect(path), route.closeOrg()) })}
      onClose={route.closeOrg}
      view={view}
      onView={setView}
    />
  );
}
