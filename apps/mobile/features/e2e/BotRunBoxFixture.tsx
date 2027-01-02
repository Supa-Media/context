import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { BotRunRows } from "../../../../packages/bots/screens/page/BotRunRows";
import type { BotRunIO } from "../console/botServer/useBotRunIO";
import type { FreshControl } from "../../../../packages/bots/screens/page/WorkspaceRow";
import type { RunKey } from "../../../../packages/bots/screens/page/runSetup";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";

/**
 * `screen=bot-run-box`: the Run panel's Box row (SUPA-241, projects/bot-box-scaling/ui-spec.md) in each state, so the
 * row can be screenshot without a seeded bot card: the default box, the flag off with a helper limit a larger box
 * would hold (still Standard-1, no badge), and the flag on at 10 and 22 helpers (Standard-3 and Standard-4, with the
 * "Larger than default" badge). Every Run row is drawn, read-only, at a side panel's width; fake values, and nothing
 * here reaches a runner.
 */
const RUN: RunSettings = { runsOn: "cloudflare", harness: "claude-code", model: "claude-sonnet-5-5", billing: "subscription", plan: null, dailyLimit: 300, batchMinutes: 10, helperLimit: 6, warmMinutes: 0, system: "runner", onlyMyComputers: false, computer: "any" };
const CASES: [string, string, number, boolean][] = [
  ["default", "Default: Standard-1, 6 helpers", 6, false],
  ["flag-off", "Flag off: 10 helpers stay on Standard-1", 10, false],
  ["larger", "Larger than default: 10 helpers, flag on", 10, true],
  ["largest", "Larger than default: 22 helpers, flag on", 22, true],
];
const KEY: RunKey = { saved: true, billing: "subscription", ends: null };
const FRESH = { fresh: "no", freshProblem: null, startFresh: () => {}, undoFresh: () => {} } as unknown as FreshControl;

export function BotRunBoxFixture() {
  const colors = useColors();
  const { width } = useWindowDimensions();
  return (
    <ScrollView style={[styles.page, { backgroundColor: colors.surface }]} contentContainerStyle={[styles.grid, { padding: width < 700 ? 16 : 32, gap: width < 700 ? 24 : 40 }]}>
      {CASES.map(([id, title, helperLimit, scaling]) => (
        <View key={id} style={styles.case} testID={`bot-run-box-case-${id}`}>
          <Text variant="treeMeta">{title}</Text>
          <BotRunRows
            slug={`fixture-${id}`}
            run={{ ...RUN, helperLimit }}
            environment={null}
            sealedKey={KEY}
            io={{} as BotRunIO}
            write={async () => null}
            onSealed={() => {}}
            environments={[]}
            workspace={undefined}
            fresh={FRESH}
            readOnly
            boxScaling={scaling}
          />
        </View>
      ))}
    </ScrollView>
  );
}

// Each case at a side panel's width, two to four across on a wide window, so a shot is a full page of panels.
const styles = StyleSheet.create({ page: { flex: 1 }, grid: { flexDirection: "row", flexWrap: "wrap" }, case: { width: 380, maxWidth: "100%", gap: 4 } });
