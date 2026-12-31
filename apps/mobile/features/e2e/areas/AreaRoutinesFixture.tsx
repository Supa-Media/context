import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { PanelRoutines, type PanelRoutinesTools } from "../../console/files/folderPage/areas/PanelRoutines";
import type { Draft, RoutineRow } from "../../console/files/folderPage/areas/areaRoutines";
import { RebuiltRoutines } from "../../console/files/folderPage/areas/rebuiltRoutines";
import { useColors } from "../../design/theme";

/**
 * `screen=area-routines[&rebuilt=1]`: an area panel's Routines on its own, at the panel's width, with a routine in each
 * state its last run can be in, then a loading one, an area with none and one no bot holds. Nothing here reaches a gateway.
 */
const NOW = Date.UTC(2026, 11, 9, 15);
const HOUR = 3_600_000;
const row = (name: string, title: string, more: Partial<RoutineRow> = {}): RoutineRow => ({ path: `areas/growth/routines/daily/${name}.md`, title, when: "Weekdays at 10 am", mode: null, paused: false, problem: null, next: NOW + 19 * HOUR, last: { at: NOW - 5 * HOUR, outcome: "sent", answeredAt: NOW - 4 * HOUR }, ...more });
const ran = (outcome: "sent" | "held" | "no_bot" | "failed", answeredAt: number | null = null) => ({ last: { at: NOW - 5 * HOUR, outcome, answeredAt } });

const ROWS: RoutineRow[] = [
  row("loop", "Manager loop", { mode: "Manager" }),
  row("signups", "Check every signup source and write what changed since the last working day", ran("sent")),
  row("digest", "Weekly digest", { ...ran("held"), when: "Mondays at 9 am, 1 pm and 5 pm" }),
  row("ads", "Ad spend", ran("failed")),
  row("new", "New idea", { last: { at: null, outcome: null, answeredAt: null } }),
  row("close", "Month-end close", { when: "Monthly on the 1st at 4 pm", paused: true, next: null }),
  row("odd", "Odd hours", { when: "", next: null, problem: "at: 27pm is not a time of day." }),
];
const DRAFT: Draft = { name: "Manager loop", repeats: "Daily", folder: "daily", days: [0, 1, 2, 3, 4], times: ["9 am", "1 pm"], everyHours: 3, paused: false, monthDay: null };

const tools = (more: Partial<PanelRoutinesTools> = {}): PanelRoutinesTools => ({
  area: "areas/growth",
  root: "areas",
  areaName: "Growth",
  routines: ROWS,
  budget: { bot: "Socials", used: 12, cap: 20 },
  pulse: ["Improve metric loop", "Manager loop"],
  canEdit: true,
  now: NOW,
  draftOf: (path) => ({ ...DRAFT, name: ROWS.find((each) => each.path === path)?.title ?? "" }),
  create: async () => null,
  change: async (path) => ({ path }),
  hasBot: true,
  pulseIsOn: true,
  pulseOn: async () => null,
  open: () => {},
  runNow: async (path) => (path.endsWith("/ads.md") ? "It was just sent. Give it a minute before running it again." : null),
  ...more,
});
const AREAS: PanelRoutinesTools[] = [
  tools(),
  tools({ routines: ROWS.slice(0, 2).map(({ next: _next, last: _last, ...rest }) => rest), budget: undefined, pulseIsOn: false }),
  tools({ routines: [], pulseIsOn: false }),
  tools({ routines: ROWS.slice(0, 1).map((each) => ({ ...each, last: { at: NOW - HOUR, outcome: "no_bot", answeredAt: null } })), budget: null }),
];

export function AreaRoutinesFixture({ rebuilt = false }: { rebuilt?: boolean }) {
  const colors = useColors();
  const compact = useWindowDimensions().width < 700;
  return (
    <ScrollView style={{ backgroundColor: colors.surface }} contentContainerStyle={styles.page}>
      {AREAS.map((each, index) => (
        <View key={index} style={styles.panel} testID={`routines-${index}`}>
          {rebuilt ? <RebuiltRoutines tools={each} compact={compact} /> : <PanelRoutines tools={each} />}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 40, padding: 24 },
  panel: { width: 312 },
});
