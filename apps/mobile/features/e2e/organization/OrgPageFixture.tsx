import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { densityFor } from "../../app/frame";
import { AsideStrip } from "../../console/aside/AsideStrip";
import { OrgPage } from "../../../../../packages/organization/screens/page/OrgPage";
import { OrgRouteProvider, type OrgRoute } from "../../../../../packages/organization/screens/page/OrgRouteContext";
import { usePanelOpener } from "../../../../../packages/organization/screens/page/usePanelOpener";
import { AREA_CHART } from "../../console/files/folderPage/areaChartHere";
import { headlineOf } from "../areaPieces";
import { areasByPosition } from "../../../../../packages/organization/screens/page/orgAreas";
import type { OrgAreas } from "../../../../../packages/organization/screens/page/useOrgAreas";
import type { OrgChartState } from "../../../../../packages/organization/screens/page/useOrgChart";
import type { Position } from "../../approvals/chart/projectAuthority";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { useColors } from "../../design/theme";
import type { OfficeSelection, OrgLiveSnapshot } from "../../../../../packages/organization/screens/office/officeModel";
import { OfficePane } from "../../../../../packages/organization/screens/office/OfficePane";
import { OFFICE_FIXTURE, OFFICE_FIXTURE_IO, OFFICE_NOW, OFFICE_PEOPLE, OFFICE_PLACE } from "./OfficeFixture";
import { FixtureSidePanel, seatSelection } from "./SeatSettingsFixture";

/**
 * `screen=org-page`: the Org chart page beside the right rail's org chart button, on a made-up company shaped like
 * the Supa HQ mockup's: a top seat, four leads with their own reports, bots and people, two empty seats and one
 * title long enough to find out whether a box overflows. `at=empty`, `at=failed` and `at=loading` draw those states;
 * `at=office` draws the Office view under the same head (the switch works both ways).
 * `at=no-areas` draws the chart as it is before its areas are read. The areas cover each way one is drawn: on target, off
 * it, still loading, hidden, with no readings, with no metric, with several metrics, and held by nobody.
 *
 * Pressing anyone in the Office view opens their side panel, as in the app (the chart view here opens none).
 * `at=person`, `at=person-full` and `at=person-quiet` open the Office view with a person's panel already out:
 * an ordinary one; one with an assistant in every state, a long name, a second seat, and large and overdue counts;
 * and one with no assistant and nothing open. Nothing here reaches a gateway.
 */
const seat = (n: number, title: string, parent: number | null, actor: string | null, kind = "bot", areas: string[] = []): Position => ({
  id: `pos-${n}`,
  title,
  parent: parent === null ? null : `pos-${parent}`,
  actor,
  kind,
  areas,
});

export const ORG_FIXTURE: Position[] = [
  seat(1, "Chief executive", null, "@ada", "human"),
  seat(2, "Head of product", 1, "@grace", "human", ["product"]),
  seat(3, "Head of operations", 1, "@lin", "human", ["finance"]),
  seat(4, "Devops lead", 1, "Ledger", "bot", ["devops", "devops/Deploys", "devops/CI-CD"]),
  seat(5, "Growth lead", 1, null, "bot", ["growth"]),
  seat(6, "Product lead", 2, "Scout"),
  seat(7, "Design lead", 6, "Quill", "bot", ["product/UI"]),
  seat(8, "Capabilities, search and agent parity lead", 6, "Tally", "bot", ["product/Search", "product/Parity"]),
  seat(9, "Tex quality lead", 6, null),
  seat(10, "Software engineer", 2, "Pipeline"),
  seat(11, "Executive assistant to the chief executive", 1, "Harbor"),
  seat(12, "Filings lead", 3, "Harbor", "bot", ["finance/Filings"]),
  seat(13, "Bookkeeping", 3, "Wren"),
  seat(14, "Incident watch", 4, "Juno"),
  seat(15, "Socials", 5, "Nora", "bot", ["growth/Socials"]),
];

/** Each area's metrics line and the value each metric reads, in order; `…` is still loading, `` has no readings. */
const AREAS: readonly [folder: string, metrics: readonly string[], values: readonly string[]][] = [
  ["", ["Active people · target 100", "Active people (not staff) · target 100"], ["64", "51"]],
  ["devops", ["Weekly deploys · target at least 500", "Small bugs older than 2 days · target 0"], ["486", "4"]],
  ["devops/Deploys", ["Failed deploys · target at most 2"], ["1"]],
  ["devops/CI-CD", ["Red main hours · target at most 4"], [""]],
  ["finance", ["Net burn · target under $600", "Monthly cost · target under $600", "Revenue · target $100 or more"], ["$412", "$630", "$120"]],
  ["finance/Filings", ["Filed · target 4"], ["Hidden"]],
  ["growth", ["New actives · target 10"], ["12"]],
  ["growth/Socials", ["Activation: share of new people who get a useful first reply within a day · target 60%"], ["31%"]],
  ["product", ["Returning users · target 20"], ["…"]],
  ["product/Search", ["Search p95 · target under 2 s"], ["1.4 s"]],
  ["product/Parity", [], []],
  ["product/UI", ["Open broken UI defects · target 0"], ["0"]],
  ["product/Privacy", ["Shift-left catch rate · target 90%"], ["94%"]],
  ["product/App", ["Weekly writers · target 50", "Load time · target under 2 s"], ["38", "1.8 s"]],
];

function fixtureAreas(): OrgAreas {
  const at = (folder: string) => (folder === "" ? "areas" : `areas/${folder}`);
  const notes = AREAS.map(([folder, metrics]) => ({ path: `${at(folder)}/about.md`, properties: { area: "true", metrics: [...metrics] } }));
  const said = new Map(AREAS.map(([folder, , values]) => [at(folder), values]));
  return {
    ...AREA_CHART!,
    ...areasByPosition(ORG_FIXTURE, "areas", notes, AREA_CHART),
    headline: (area, metric) => {
      const value = said.get(area.folder)?.[area.metrics.indexOf(metric)] ?? "";
      const status = value === "" ? "none" : value === "…" ? "loading" : value === "Hidden" ? "hidden" : "ok";
      return headlineOf(
        { ...area, metrics: [metric] },
        { value, date: "", series: [], from: "workspace", status, metricPath: null, inputs: "", when: "", period: "7d", state: "unknown", limit: null },
      );
    },
  };
}
const AREAS_FIXTURE = fixtureAreas();

function stateFor(at: string | undefined): OrgChartState {
  if (at === "empty") return { kind: "ready", positions: [], version: 0 };
  if (at === "failed") return { kind: "failed", said: "Ask a workspace owner or eligible reviewer for access." };
  if (at === "loading") return { kind: "loading" };
  return { kind: "ready", positions: ORG_FIXTURE, version: 4 };
}

type Seat = OrgLiveSnapshot["positions"][number];

/** The account ids of the office fixture's people: the first has an assistant, the last none and nothing open. */
const [ADA, , JO] = [...OFFICE_PEOPLE.keys()];

/** `at=person-full`: the office with the first person's panel as full as it gets. */
function fullOffice(): OrgLiveSnapshot {
  const assistant = (n: number, handle: string, name: string, status: "online" | "offline" | "paused" | "idle" | "never"): Seat => ({
    id: `pos-${n}`,
    title: `Assistant ${n}`,
    areas: [],
    parent: "pos-1",
    holder: { handle, kind: "bot", status, name },
    obligations: { open: 0, working: 0, waiting: 0, overdue: 0 },
    assists: ["pos-1"],
  });
  return {
    ...OFFICE_FIXTURE,
    positions: [
      ...OFFICE_FIXTURE.positions.map((p) => (p.id === "pos-1" ? { ...p, obligations: { open: 128, working: 14, waiting: 114, overdue: 37 } } : p)),
      assistant(31, "harbor-two", "Harbor", "offline"),
      assistant(32, "scout-two", "Scout", "paused"),
      assistant(33, "lumen-two", "Lumen", "idle"),
      assistant(34, "echo-two", "Echo", "never"),
      assistant(35, "planner", "Quarterly planning and board preparation assistant for the whole company", "online"),
      {
        id: "pos-36",
        title: "Acting treasurer, filings and the company's relationship with its auditors",
        areas: ["finance"],
        parent: "pos-1",
        holder: { handle: ADA!, kind: "human" },
        obligations: { open: 6, working: 1, waiting: 5, overdue: 2 },
      },
    ],
  };
}

/** The office `at=` reads, and whose panel it has out as the page opens. */
function personFor(at: string | undefined): { snapshot: OrgLiveSnapshot; selected: OfficeSelection | null } {
  if (at === "person") return { snapshot: OFFICE_FIXTURE, selected: { kind: "actor", id: ADA! } };
  if (at === "person-full") return { snapshot: fullOffice(), selected: { kind: "actor", id: ADA! } };
  if (at === "person-quiet") return { snapshot: OFFICE_FIXTURE, selected: { kind: "actor", id: JO! } };
  return { snapshot: OFFICE_FIXTURE, selected: null };
}

export function OrgPageFixture({ at }: { at?: string } = {}) {
  const colors = useColors();
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const [open, setOpen] = useState(true);
  const [{ snapshot, selected: pressed }] = useState(() => personFor(at));
  const [view, setView] = useState<"chart" | "office">(at === "office" || pressed !== null ? "office" : "chart");
  const [selected, setSelected] = useState(pressed);
  const [fromPanel, setFromPanel] = useState(false);
  const remember = usePanelOpener(selected !== null);
  const select = (next: OfficeSelection | null) => {
    if (next !== null) remember();
    setFromPanel(false);
    setSelected(next);
  };
  const [io] = useState(() => (snapshot === OFFICE_FIXTURE ? OFFICE_FIXTURE_IO : { ...OFFICE_FIXTURE_IO, live: async () => snapshot }));
  const route: OrgRoute = {
    open,
    workspaceId: "w-fixture",
    openOrg: () => setOpen(true),
    closeOrg: () => setOpen(false),
    toggle: () => setOpen((now) => !now),
  };
  const panel =
    open && view === "office" && selected !== null ? (
      <FixtureSidePanel
        key={`${selected.kind}:${selected.id}`}
        snapshot={snapshot}
        selection={seatSelection(selected)}
        takeFocus={fromPanel || compact}
        onPick={(next) => {
          setFromPanel(true);
          setSelected(next);
        }}
        onClose={() => setSelected(null)}
        fill={compact}
      />
    ) : null;
  return (
    <OrgRouteProvider value={route}>
      <View style={[styles.frame, { backgroundColor: colors.noteSheet }]}>
        {/* On a phone the panel is the page, as in the app. */}
        <View style={[styles.page, panel !== null && compact && styles.under]}>
          {open ? (
            <OrgPage
              workspaceId="w-fixture"
              compact={compact}
              onClose={route.closeOrg}
              state={stateFor(at)}
              {...(at === "no-areas" ? {} : { areas: AREAS_FIXTURE })}
              onArea={() => {}}
              onSeat={() => {}}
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
              {...(view === "office" ? { view: <OfficePane io={io} selected={selected} onSelect={select} now={() => OFFICE_NOW} people={OFFICE_PEOPLE} place={OFFICE_PLACE} /> } : {})}
            />
          ) : null}
        </View>
        {panel}
        {compact ? null : <AsideStrip tabs={["meetings", "tex"]} showing="meetings" recording={false} onUnfold={() => {}} />}
      </View>
    </OrgRouteProvider>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, flexDirection: "row", minHeight: "100%" },
  page: { flex: 1, minWidth: 0 },
  under: { display: "none" },
});
