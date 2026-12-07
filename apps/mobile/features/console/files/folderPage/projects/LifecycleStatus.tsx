/**
 * A project's Status section in the side panel (Seyi, 2026-12-07; doc projects/project-lifecycle/about.md
 * in @supa): one line that says what holds the project up, then every step of its `lifecycle.csv` as a
 * line in the panel's own grammar (26pt over a hairline, `meta` words, a 13pt mark): done steps say who
 * and when, the open step says who has it, later steps are dimmed. Neighbouring verification steps carry
 * "side by side". Read only; mock-only until Steve Jobs scopes the build (`lifecycleLook`).
 */

import { Pressable, StyleSheet, View } from "react-native";
import { Circle, Svg } from "react-native-svg";
import { Icon } from "../../../../design/components/Icon";
import { Pill } from "../../../../design/components/Pill";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { useMemo } from "react";
import type { FolderListSource } from "../../listBlock/model";
import { usePanelBody } from "../panel/usePanelBody";
import { approvedBy, blockingLine, currentSteps, lifecyclePathOf, parseLifecycle, stepsDone, type LifecycleStep } from "./lifecycle";

/** Whether the panel draws a project's lifecycle: a fixture's switch until the build is scoped. */
export const lifecycleLook: { on: boolean; settings: boolean } = { on: false, settings: false };

export function setLifecycleLook(on: boolean, settings = false): void {
  lifecycleLook.on = on;
  lifecycleLook.settings = settings;
}

const MARK = 13;

/** "2026-12-07 10:40 AM ET" as the panel says a time: "10:40 AM Dec 7". */
export function shortAt(at: string): string {
  const found = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}:\d{2}\s*[AP]M)/i.exec(at.trim());
  if (found === null) return at;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(found[2]) - 1] ?? "";
  return `${found[4]!.toUpperCase()} ${month} ${Number(found[3])}`;
}

/** A project's Status section, read from the `lifecycle.csv` in its folder; nothing when it has none or the look is off. */
export function ProjectLifecycle({
  source,
  project,
  kind,
  onOpen,
}: {
  source: FolderListSource | undefined;
  project: string;
  kind: "folder" | "note";
  onOpen: (link: string) => void;
}) {
  const path = lifecycleLook.on ? lifecyclePathOf(project, kind) : null;
  const body = usePanelBody(source, path);
  const steps = useMemo(() => (body.kind === "text" ? parseLifecycle(body.text) : []), [body]);
  return <LifecycleStatus steps={steps} onOpen={onOpen} />;
}

export function LifecycleStatus({ steps, onOpen }: { steps: readonly LifecycleStep[]; onOpen: (link: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  if (steps.length === 0) return null;
  const open = new Set(currentSteps(steps).map((step) => step.id));
  const { done, total } = stepsDone(steps);
  const blocker = blockingLine(steps);
  return (
    <View style={styles.section} testID="task-panel-lifecycle">
      <Text variant="eyebrow" style={styles.head}>{`Status · ${done} of ${total} steps`}</Text>
      {blocker === null ? (
        <View style={[styles.blocker, styles.blockerDone]} testID="lifecycle-blocker">
          <Icon name="check" size={11} color={colors.ok} />
          <Text variant="meta" style={styles.blockerWords}>
            Every step is done
          </Text>
        </View>
      ) : (
        <View style={[styles.blocker, blocker.kind === "blocked" ? styles.blockerStop : blocker.kind === "moving" ? styles.blockerMoving : null]} testID={`lifecycle-blocker-${blocker.kind}`}>
          {blocker.kind === "moving" ? (
            <View style={[styles.pip, { backgroundColor: colors.accent }]} />
          ) : (
            <Icon name="pause" size={10} color={blocker.kind === "blocked" ? colors.crit : colors.warn} />
          )}
          <Text variant="meta" style={styles.blockerWords}>
            {blocker.words}
          </Text>
        </View>
      )}
      {steps.map((step, at) => {
        const sideBySide = step.type === "verification" && (steps[at - 1]?.type === "verification" || steps[at + 1]?.type === "verification");
        return <StepLine key={step.id} step={step} current={open.has(step.id)} sideBySide={sideBySide} onOpen={onOpen} colors={colors} />;
      })}
    </View>
  );
}

function StepLine({
  step,
  current,
  sideBySide,
  onOpen,
  colors,
}: {
  step: LifecycleStep;
  current: boolean;
  sideBySide: boolean;
  onOpen: (link: string) => void;
  colors: Colors;
}) {
  const styles = useThemedStyles(makeStyles);
  const closed = step.state === "done" || step.state === "skipped";
  const later = !closed && !current;
  const linkable = step.state === "done" && /\.(md|csv)$|^https?:\/\//.test(step.link);
  const who = step.state === "done" ? step.by : current ? whoHasIt(step) : "";
  const words = (
    <>
      <StepMark step={step} current={current} colors={colors} />
      <Text variant="meta" numberOfLines={1} style={[styles.words, later && styles.later, step.state === "skipped" && styles.later]}>
        {step.step}
        {who === "" ? null : <Text variant="meta" style={styles.who}>{` · ${who}`}</Text>}
      </Text>
      {sideBySide && !closed ? (
        <Pill flat testID="lifecycle-side-by-side">
          side by side
        </Pill>
      ) : null}
      {step.state === "done" && step.at !== "" ? (
        <Text variant="meta" style={styles.when}>
          {shortAt(step.at)}
        </Text>
      ) : null}
      {step.state === "skipped" ? (
        <Text variant="meta" style={styles.when}>
          skipped
        </Text>
      ) : null}
    </>
  );
  return linkable ? (
    <Pressable onPress={() => onOpen(step.link)} role="link" style={styles.line} testID={`lifecycle-step-${step.id}`}>
      {words}
    </Pressable>
  ) : (
    <View style={styles.line} testID={`lifecycle-step-${step.id}`}>
      {words}
    </View>
  );
}

/** Who has the open step: its approvers with a tick on those who said yes, else its owner. */
function whoHasIt(step: LifecycleStep): string {
  if (step.approvers.length === 0) return step.owner;
  const yes = approvedBy(step);
  return step.approvers.map((who) => (yes.includes(who) ? `${who} ✓` : who)).join(", ");
}

/** Done: a filled check. Open: the accent ring with its centre. Blocked: the pause mark. Later: a dotted ring. */
function StepMark({ step, current, colors }: { step: LifecycleStep; current: boolean; colors: Colors }) {
  const styles = useThemedStyles(makeStyles);
  if (step.state === "done") {
    return (
      <View style={[styles.mark, { borderColor: colors.ok, backgroundColor: colors.ok }]} accessibilityLabel="Done">
        <Icon name="check" size={9} color={colors.ground} />
      </View>
    );
  }
  if (step.state === "blocked") {
    return (
      <View style={[styles.mark, { borderColor: colors.crit }]} accessibilityLabel="Blocked">
        <Icon name="pause" size={7} color={colors.crit} />
      </View>
    );
  }
  if (step.state === "skipped") {
    return (
      <View style={[styles.mark, { borderColor: colors.lineStrong }]} accessibilityLabel="Skipped">
        <View style={[styles.dash, { backgroundColor: colors.chromeMuted }]} />
      </View>
    );
  }
  if (current) {
    return (
      <View style={styles.box} accessibilityLabel="Now">
        <Svg width={MARK} height={MARK} viewBox={`0 0 ${MARK} ${MARK}`}>
          <Circle cx={MARK / 2} cy={MARK / 2} r={(MARK - 1.5) / 2} stroke={colors.accent} strokeWidth={1.5} fill="none" />
          <Circle cx={MARK / 2} cy={MARK / 2} r={2.5} fill={colors.accent} />
        </Svg>
      </View>
    );
  }
  return (
    <View style={styles.box} accessibilityLabel="Not yet">
      <Svg width={MARK} height={MARK} viewBox={`0 0 ${MARK} ${MARK}`}>
        <Circle cx={MARK / 2} cy={MARK / 2} r={(MARK - 1) / 2} stroke={colors.lineStrong} strokeWidth={1} strokeDasharray="1.5 2" fill="none" />
      </Svg>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: 0 },
    head: { paddingBottom: space.x1 },
    blocker: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      paddingHorizontal: space.x2,
      paddingVertical: space.x1,
      marginBottom: space.x1,
      borderRadius: radii.sm,
      backgroundColor: colors.warnWash,
    },
    blockerStop: { backgroundColor: colors.critWash },
    blockerDone: { backgroundColor: colors.okWash },
    blockerMoving: { backgroundColor: colors.accentDim },
    pip: { width: 7, height: 7, borderRadius: radii.pill },
    blockerWords: { flex: 1, minWidth: 0, color: colors.text },
    line: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    words: { flex: 1, minWidth: 0, color: colors.text },
    who: { color: colors.text2 },
    later: { color: colors.chromeMuted },
    when: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    box: { width: MARK, height: MARK, flexShrink: 0 },
    mark: { width: MARK, height: MARK, borderRadius: radii.pill, borderWidth: 1.5, alignItems: "center", justifyContent: "center", flexShrink: 0 },
    dash: { width: 5, height: 1.5, borderRadius: 1 },
  });
