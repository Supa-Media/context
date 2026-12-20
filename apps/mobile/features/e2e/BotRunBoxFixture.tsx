import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { BotRunRows } from "../console/files/folderPage/areas/BotRunRows";
import type { BotRunIO } from "../console/files/folderPage/areas/useBotRunIO";
import type { FreshControl } from "../console/files/folderPage/areas/WorkspaceRow";
import type { RunKey } from "../console/files/folderPage/areas/runSetup";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";

/**
 * `screen=bot-run-box`: the Run panel's Box row (SUPA-241, projects/bot-box-scaling/ui-spec.md) in each state, so the
 * row can be screenshot without a seeded bot card: the default box, the flag off with a helper limit a larger box
 * would hold (still Standard-1, no badge), and the flag on at 10 and 22 helpers (Standard-2 and Standard-4, with the
 * "Larger than default" badge). Read-only rows, fake values; nothing here reaches a runner.
 */
const RUN: RunSettings = { runsOn: "cloudflare", harness: "claude-code", model: "claude-sonnet-5-5", billing: "subscription", plan: null, dailyLimit: 300, batchMinutes: 10, helperLimit: 6 };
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
    <ScrollView style={[styles.page, { backgroundColor: colors.surface }]} contentContainerStyle={{ padding: width < 700 ? 16 : 32 }}>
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
            only={["batch", "box", "helpers"]}
            readOnly
            boxScaling={scaling}
          />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 }, case: { maxWidth: 520, width: "100%", gap: 4, marginBottom: 24 } });
