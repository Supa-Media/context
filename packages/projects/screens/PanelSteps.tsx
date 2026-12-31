/**
 * A project's Status section in the side panel (Seyi, 2026-12-07; doc projects/project-lifecycle/about.md in @supa),
 * read from the nearest `lifecycle.csv`: its step track, with the open step's file to open and Approve for a waiting
 * approver, then every step as a line (`StepLine`). "Edit lifecycle" opens the file in the CSV editor: there is no
 * settings screen of its own.
 *
 * - A project with no file of its own shows its folder's steps as not started, and Start lifecycle copies them in.
 * - An open step that waits on a name reaching no inbox says so under the track, with the waiting mark (SUPA-201).
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { FolderAppViews } from "@context/sdk/folder";
import { Button, space, StatusWords, Text, TextLink, useThemedStyles, type Colors } from "@context/sdk/screens";
import { blockingLine, currentSteps, noInboxLines, projectPause, stepsDone, type LifecycleStep } from "./logic/lifecycle";
import { isGraphStep, linkedFile, myApproval } from "./logic/stepWords";
import { useLifecycleSheet, type LifecycleSheet } from "./logic/useLifecycleSheet";
import { StepLine } from "./StepLine";
import { StepTrack } from "./StepTrack";

type PanelStepsProps = Parameters<FolderAppViews["panel"]["Steps"]>[0];

export function PanelSteps({ host, source, item, ...props }: PanelStepsProps) {
  const sheet = useLifecycleSheet(host, source, item.path, item.kind);
  return sheet === null ? null : <Steps {...props} {...sheet} status={item.status} me={host?.me ?? []} />;
}

export interface StepsProps extends LifecycleSheet, Pick<PanelStepsProps, "onOpen" | "onEdit" | "phone"> {
  readonly status: string;
  readonly me: readonly string[];
}

/** The folder's steps as they would begin in the project: every one still to come. */
const unstarted = (step: LifecycleStep): LifecycleStep => ({ ...step, state: "waiting", by: "", at: "", approved: [], note: "" });

export function Steps({ steps: read, path, own, noInbox, problem, status, me, phone, onOpen, onEdit, onApprove, changes }: StepsProps) {
  const styles = useThemedStyles(makeStyles);
  const now = Date.now();
  // The first open step shows its details until another is pressed.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  if (read.length === 0) return null;
  const started = path === own;
  const pause = projectPause(status);
  const moving = started && pause === null;
  const steps = started ? read : read.map(unstarted);
  const current = moving ? currentSteps(steps) : [];
  const open = new Set(current.map((step) => step.id));
  const head = current[0];
  const file = head === undefined ? null : linkedFile(head.link);
  const { done, total } = stepsDone(steps);
  const quiet = pause !== null ? `Project ${pause}` : started ? null : `Not started · steps from ${path}`;
  const line = quiet === null ? blockingLine(steps) : { kind: "waiting", words: quiet };
  const unreached = moving ? noInboxLines(steps, noInbox) : [];
  const mine = current.find((step) => myApproval(step, me) !== null);
  const canAct = (step: LifecycleStep) => open.has(step.id) || (isGraphStep(step) && step.state === "blocked" && pause === null);
  const verifies = (at: number) => steps[at]?.type === "verification";
  return (
    <View testID="task-panel-lifecycle">
      <View style={styles.head}>
        <View style={styles.count}>
          <Text variant="meta" style={styles.title}>
            Steps
          </Text>
          <Text variant="meta" style={styles.muted}>{`${done} of ${total} done`}</Text>
        </View>
        {started && isGraphStep(steps[0]!) ? (
          <TextLink label="History" onPress={() => onEdit(own.replace(/lifecycle\.csv$/, "activity.csv"))} testID="lifecycle-history" />
        ) : null}
        <TextLink label="Edit lifecycle" onPress={() => onEdit(path)} testID="lifecycle-edit" />
      </View>
      <View style={styles.now} testID={line === null ? "lifecycle-blocker" : `lifecycle-blocker-${line.kind}`} accessibilityLabel={line?.words ?? "Every step is closed"}>
        {quiet === null ? null : pause !== null ? (
          <StatusWords tone="waiting" variant="meta">
            {quiet}
          </StatusWords>
        ) : (
          <Text variant="meta" style={styles.muted} testID="lifecycle-not-started">
            {quiet}
          </Text>
        )}
        {/* The track and Open on one line, Approve under them, at every width (A-P19, Steve Jobs, 2026-12-07). */}
        <View style={styles.track} testID="lifecycle-blocker-line">
          <StepTrack steps={steps} open={open} variant="rowTitle" testID="lifecycle-track" />
          {file === null ? null : (
            <View style={styles.openLink}>
              <TextLink label={head?.id === "brief" ? "Open brief ↗" : "Open ↗"} onPress={() => onOpen(file)} testID="lifecycle-open" />
            </View>
          )}
        </View>
        {unreached.length === 0 ? null : (
          <View style={styles.noInbox} testID="lifecycle-no-inbox-lines">
            {unreached.map((words, at) => (
              <View key={words} style={styles.act}>
                <StatusWords tone="waiting" variant="meta" testID={at === 0 ? "lifecycle-no-inbox" : `lifecycle-no-inbox-${at}`}>
                  {words}
                </StatusWords>
              </View>
            ))}
          </View>
        )}
        {mine === undefined ? null : (
          <View style={styles.act} testID="lifecycle-approve-row">
            <Button label="Approve" kind="quiet" size="sm" onPress={() => onApprove(mine, myApproval(mine, me)!)} accessibilityLabel={`Approve ${mine.step}`} testID="lifecycle-approve" />
          </View>
        )}
        {started || pause !== null || changes === undefined ? null : (
          <View style={styles.act} testID="lifecycle-start-row">
            <Button label="Start lifecycle" kind="quiet" size="sm" onPress={changes.onStart} accessibilityLabel="Start lifecycle: copy these steps into this project" testID="lifecycle-start" />
          </View>
        )}
      </View>
      {problem === null ? null : (
        <Text variant="meta" style={styles.problem} testID="lifecycle-problem">
          {problem}
        </Text>
      )}
      {steps.map((step, at) => {
        const expanded = step.id === (picked === undefined ? head?.id : picked);
        return (
          <StepLine
            key={step.id}
            step={step}
            current={open.has(step.id)}
            sideBySide={verifies(at) && (verifies(at - 1) || verifies(at + 1))}
            expanded={expanded}
            onToggle={() => setPicked(expanded ? null : step.id)}
            onOpen={onOpen}
            phone={phone}
            now={now}
            paused={pause !== null}
            actions={started && canAct(step) ? (changes ?? null) : null}
          />
        );
      })}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2, paddingBottom: space.x1 },
    count: { flexDirection: "row", alignItems: "baseline", gap: space.x2, flexShrink: 1 },
    title: { fontWeight: "600", color: colors.chromeMuted },
    muted: { color: colors.chromeMuted },
    now: { flexDirection: "column", alignItems: "stretch", gap: space.x1, paddingVertical: space.x1, marginBottom: space.x1 },
    track: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    openLink: { flexShrink: 0, marginLeft: "auto" },
    act: { flexDirection: "row" },
    // Set apart from the track, so it doesn't read as one more step (Mock Verifier, 2026-12-09).
    noInbox: { paddingTop: space.x2, gap: space.x1 },
    problem: { color: colors.critText, paddingBottom: space.x1 },
  });
