/**
 * Status line options for Sayo (Billy t_dcs5, Dec 8 2026: "urkel should do more research on whats makes a good
 * status line"). MOCK ONLY: read in e2e fixture builds from `?statusline=1..4`; 0 (every real build) draws
 * today's panel. Built from the app's own Pill, Button, TextLink, Card, Text and ProgressMeter; nothing new.
 * Urkel, Dec 8 2026. Note: areas/product/steve-jobs/Design/UI/status-line-options.md in @supa.
 */

import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Card } from "../../../../design/components/Card";
import { Pill, type PillTone } from "../../../../design/components/Pill";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { ProgressMeter } from "../ProgressMeter";
import { blockingLine, currentSteps, stepsDone, type LifecycleStep } from "./lifecycle";

export type StatusLineOption = 0 | 1 | 2 | 3 | 4;

let option: StatusLineOption = 0;
let rowSteps = new Map<string, readonly LifecycleStep[]>();

export function setStatusLineOption(next: StatusLineOption): void {
  option = next;
}

export function statusLineOption(): StatusLineOption {
  return option;
}

/** The fixture's lifecycles by project folder name, so a row can say its step (mock only). */
export function setRowSteps(next: Map<string, readonly LifecycleStep[]>): void {
  rowSteps = next;
}

export function rowStepsOf(path: string): readonly LifecycleStep[] | undefined {
  for (const [name, steps] of rowSteps) if (path.includes(`/${name}/`) || path.endsWith(`/${name}`) || path.includes(`/${name}.`)) return steps;
  return undefined;
}

/** Option 4: the one pill's word, from the lifecycle. */
export function lifecycleWord(steps: readonly LifecycleStep[]): { tone: PillTone; label: string } {
  const line = blockingLine(steps);
  if (line === null) return { tone: "ok", label: "Done" };
  if (line.kind === "blocked") return { tone: "crit", label: "Blocked" };
  if (line.kind === "waiting") return { tone: "warn", label: "Needs approval" };
  return { tone: "accent", label: "Moving" };
}

function nextStep(steps: readonly LifecycleStep[]): LifecycleStep | undefined {
  const open = new Set(currentSteps(steps).map((step) => step.id));
  return steps.find((step) => step.state === "waiting" && !open.has(step.id));
}

/** The top of the Status section, one of four ways. */
export function StatusTop({
  steps,
  health,
  file,
  fileLabel,
  canApprove,
  onOpen,
  onApprove,
}: {
  steps: readonly LifecycleStep[];
  health: { tone: PillTone; label: string } | null;
  file: string | null;
  fileLabel: string;
  canApprove: boolean;
  onOpen: (path: string) => void;
  onApprove: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const line = blockingLine(steps);
  const next = nextStep(steps);
  const { done, total } = stepsDone(steps);
  const sentence = line === null ? "Every step is done." : `${line.words}.`;
  const open = file === null ? null : <TextLink label={fileLabel} onPress={() => onOpen(file)} testID="lifecycle-open" />;
  const approve = canApprove ? (
    <View style={styles.act}>
      <Button label="Approve" kind="primary" size="sm" onPress={onApprove} testID="lifecycle-approve" />
    </View>
  ) : null;

  if (option === 1) {
    // Quiet sentence: no wash, no icon. Ink words say who and what; colour lives only in the pill under the title.
    return (
      <View style={styles.top} testID="statusline-1">
        <Text variant="tree" style={styles.sentence}>{sentence}</Text>
        <View style={styles.metaLine}>
          {next === undefined ? null : <Text variant="meta" style={styles.muted}>{`Next: ${next.step}`}</Text>}
          {open}
        </View>
        {approve}
      </View>
    );
  }
  if (option === 2) {
    // The update card: the project's one pill, a headline, then Needs and Next, in the app's Card.
    return (
      <Card style={styles.card} testID="statusline-2">
        <View style={styles.cardHead}>
          {health === null ? null : (
            <Pill tone={health.tone} dot>
              {health.label}
            </Pill>
          )}
          <Text variant="meta" style={styles.muted}>{`Step ${Math.min(done + 1, total)} of ${total}`}</Text>
        </View>
        <Text variant="tree" style={styles.sentence}>{sentence}</Text>
        {next === undefined ? null : (
          <Text variant="meta" style={styles.muted}>
            <Text variant="meta" style={styles.label}>{"Next  "}</Text>
            {next.step}
          </Text>
        )}
        <View style={styles.metaLine}>
          {approve}
          {open}
        </View>
      </Card>
    );
  }
  if (option === 3) {
    // Step track: where it is in its steps, as a bar, then the one sentence.
    return (
      <View style={styles.top} testID="statusline-3">
        <ProgressMeter done={done} total={total} label={currentSteps(steps).map((step) => step.step).join(" + ") || "Done"} wide />
        <Text variant="tree" style={styles.sentence}>{sentence}</Text>
        <View style={styles.metaLine}>
          {approve}
          {open}
        </View>
      </View>
    );
  }
  // Option 4: no line at all. The pill by the title says it; the open step below names who.
  return (
    <View style={[styles.metaLine, styles.top]} testID="statusline-4">
      {approve}
      {open}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    top: { gap: space.x1, paddingBottom: space.x2 },
    sentence: { color: colors.text },
    muted: { color: colors.text2 },
    label: { color: colors.chromeMuted },
    metaLine: { flexDirection: "row", alignItems: "center", gap: space.x3, flexWrap: "wrap" },
    act: { flexDirection: "row", paddingTop: space.x1 },
    card: { gap: space.x2, marginBottom: space.x2, padding: space.x3 },
    cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2 },
  });
