import { useState } from "react";
import { StatusIcon } from "../../../design/components/StatusWords";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Row } from "../../../design/components/Card";
import { FormError } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { Confirm } from "../../files/Dialogs";
import type { ConsoleStorage } from "../../types";
import {
  MOVED,
  OWN_MOVE,
  STILL_LIVE,
  STILL_LIVE_OWN,
  STOP,
  STOP_OWN,
  TAKE_IT_WITH_YOU,
  describeHandoffFailure,
  existingFilesLine,
  failureHeadline,
  retainedLine,
  stoppedLine,
} from "./copy";
import { RowButton, SettingsRow } from "../../settings/rows/SettingsRow";
import { handoffSteps, type HandoffStep } from "./steps";
import { ExistingFilesChoice, type ExistingFilesAnswer } from "./ExistingFilesChoice";

/**
 * Moving a workspace's files, in Settings › Storage.
 *
 * On Context's storage this is the way out of it. On storage the owner holds
 * (a bucket) it is the move to another bucket of theirs (`to_own`,
 * `docs/design/own-storage-moves`), drawn with the same steps, stop and
 * failure states. Below, "managed" describes the first case.
 *
 * One row with one job per state: offer the move while the
 * workspace is on Context's storage; show the five steps while it moves, with
 * a way to stop it; say plainly why a move paused and which files did it; and,
 * for a week after it finished, offer the way back. The download is its own row
 * on the page in every state, because taking your files is never behind
 * anything (`CLAUDE.md`, non-negotiable #1).
 *
 * On storage the owner holds, draws nothing for anyone but an owner.
 */
export function HandoffCard({
  storage,
  owner,
  onMove,
  onStop,
  onSwitchBack,
  onChooseExisting,
  now = Date.now(),
}: {
  storage: ConsoleStorage;
  /** Whether this viewer may move storage. Absent actions mean no controls. */
  owner: boolean;
  onMove: () => void;
  onStop?: () => Promise<unknown>;
  onSwitchBack?: () => void;
  /** Answers a bucket that already has files: merge, or start fresh. */
  onChooseExisting?: (answer: ExistingFilesAnswer) => Promise<unknown>;
  now?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState(false);

  const retained =
    storage.managed !== true &&
    storage.managedRetainedUntil !== undefined &&
    storage.managedRetainedUntil > now;
  const ownStorage = storage.managed !== true && !retained;
  if (ownStorage && !owner) return null;
  const stillLive = ownStorage ? STILL_LIVE_OWN : STILL_LIVE;
  const stopCopy = ownStorage ? STOP_OWN : STOP;

  if (retained) {
    return (
      <SettingsRow
        icon="drive"
        title={MOVED.title}
        value={retainedLine(storage.managedRetainedUntil!)}
        wrap
        testID="storage-handoff-done"
        valueTestID="storage-handoff-retained"
        control={
          owner && onSwitchBack !== undefined ? (
            <RowButton label="Switch back" accessibilityLabel={MOVED.switchBack} onPress={onSwitchBack} testID="storage-switch-back" />
          ) : null
        }
      />
    );
  }

  const stop = async () => {
    setConfirming(false);
    if (onStop === undefined) return;
    setStopping(true);
    try {
      await onStop();
    } finally {
      setStopping(false);
    }
  };

  if (storage.handoffStatus === "copying") {
    const steps = handoffSteps({
      phase: storage.handoffPhase,
      claimed: storage.handoffClaimed,
      total: storage.handoffObjectsTotal,
      processed: storage.handoffObjectsProcessed,
      readyToSwitch: storage.handoffReadyToSwitch,
    });
    const existing = existingFilesLine(storage.handoffExistingFiles);
    return (
      <View testID="storage-handoff-moving" style={styles.card}>
        <Text variant="rowTitle">
          {storage.handoffBucket === undefined
            ? "Moving to your bucket"
            : `Moving to ${storage.handoffBucket}`}
        </Text>
        {existing === null ? null : (
          <Text variant="rowSub" style={styles.line} testID="storage-handoff-existing">
            {existing}
          </Text>
        )}
        <View style={styles.steps} role="status" testID="storage-handoff-progress">
          {steps.map((step) => (
            <StepRow key={step.key} step={step} styles={styles} />
          ))}
        </View>
        <Text variant="rowSub" style={styles.line}>
          {`${stillLive} You can close this page; the move carries on.`}
        </Text>
        <Row style={styles.actions}>
          {owner && storage.handoffReadyToSwitch !== true && onStop !== undefined ? (
            <Button
              label={stopping ? "Stopping…" : stopCopy.button}
              disabled={stopping}
              onPress={() => setConfirming(true)}
              testID="storage-handoff-stop"
            />
          ) : null}
        </Row>
        {confirming ? (
          <Confirm
            title={stopCopy.title}
            body={stopCopy.body}
            confirmLabel={stopCopy.button}
            onCancel={() => setConfirming(false)}
            onConfirm={() => void stop()}
          />
        ) : null}
      </View>
    );
  }

  if (
    storage.handoffStatus === "failed" &&
    (storage.handoffErrorCode === "DESTINATION_NOT_EMPTY" ||
      storage.handoffErrorCode === "DESTINATION_NOT_CLEARED") &&
    owner &&
    onChooseExisting !== undefined &&
    storage.handoffBucket !== undefined
  ) {
    return (
      <View testID="storage-handoff-failed" style={styles.card}>
        <FormError
          headline={failureHeadline(storage.handoffErrorCode, 0)}
          next={describeHandoffFailure(storage.handoffErrorCode, stillLive)}
        />
        <ExistingFilesChoice
          bucket={storage.handoffBucket}
          onChoose={onChooseExisting}
          onOther={onMove}
        />
      </View>
    );
  }

  if (storage.handoffStatus === "failed" && storage.handoffErrorCode !== "CANCELLED") {
    const failed = storage.handoffFailedKeys ?? [];
    return (
      <View testID="storage-handoff-failed" style={styles.card}>
        <FormError
          headline={failureHeadline(storage.handoffErrorCode, failed.length)}
          next={describeHandoffFailure(storage.handoffErrorCode, stillLive)}
        />
        {failed.length > 0 ? (
          <View style={styles.failedList} testID="storage-handoff-failed-files">
            {failed.map((key) => (
              <Text key={key} variant="mono">
                {key}
              </Text>
            ))}
          </View>
        ) : null}
        <Row style={styles.actions}>
          {owner ? <Button label="Retry" onPress={onMove} testID="storage-handoff" /> : null}
        </Row>
      </View>
    );
  }

  if (!owner) return null;
  const move = ownStorage ? OWN_MOVE : TAKE_IT_WITH_YOU;
  return (
    <SettingsRow
      icon="out"
      title={move.title}
      value={storage.handoffStatus === "failed" ? stoppedLine(storage.handoffBucket) : move.line}
      wrap={storage.handoffStatus === "failed"}
      testID={ownStorage ? "storage-own-move-offer" : "storage-handoff-offer"}
      valueTestID={storage.handoffStatus === "failed" ? "storage-handoff-stopped" : undefined}
      control={
        <RowButton label="Move" accessibilityLabel={move.move} onPress={onMove} testID={ownStorage ? "storage-own-move" : "storage-handoff"} />
      }
    />
  );
}

function StepRow({ step, styles }: { step: HandoffStep; styles: ReturnType<typeof makeStyles> }) {
  const mark = step.state === "done" ? "done" : step.state === "current" ? "track" : "quiet";
  return (
    <View style={styles.step} testID={`storage-handoff-step-${step.key}`}>
      <View style={styles.stepHead}>
        <View style={styles.mark}>
          <StatusIcon tone={mark} />
        </View>
        <Text variant={step.state === "current" ? "rowTitle" : "rowSub"}>{step.label}</Text>
      </View>
      {step.progress === undefined ? null : (
        <View style={styles.barRow}>
          <View
            style={styles.track}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={step.progress.total}
            aria-valuenow={step.progress.done}
          >
            <View
              style={[
                styles.fill,
                { width: `${Math.round((step.progress.done / step.progress.total) * 100)}%` },
              ]}
            />
          </View>
          <Text variant="meta">
            {`${step.progress.done.toLocaleString("en-US")} of ${step.progress.total.toLocaleString("en-US")}`}
          </Text>
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: { marginTop: 12 },
    line: { marginTop: 6 },
    actions: { marginTop: 14, flexWrap: "wrap", gap: 8 },
    steps: { marginTop: 12, gap: 10 },
    step: { gap: 6 },
    stepHead: { flexDirection: "row", alignItems: "center", gap: 8 },
    mark: { width: 16 },
    barRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 24 },
    track: {
      flex: 1,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.surface3,
      overflow: "hidden",
    },
    fill: { height: 6, borderRadius: 3, backgroundColor: colors.accent },
    failedList: { marginTop: 10, gap: 4 },
  });
