import { useEffect, useState } from "react";
import { Dialog, DialogActions } from "../design/components/Dialog";
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { useThemedStyles, type Colors } from "../design/theme";
import { useReachability } from "../offline/reachability";
import { formatActivity, recentActivity } from "../observability/activity";
import { FeedbackForm, type ShotState } from "./FeedbackForm";
import { bytesToBase64, newClientReportId, type FeedbackDraft } from "./model";
import { discard, enqueue, submit, type SubmitOutcome } from "./queue";
import { captureScreen } from "./screenshot";
import type { OpenReport } from "./request";

/**
 * The feedback report as a dialog on a pointer layout and a sheet on a phone.
 *
 * It owns the report while it is on screen: the message, which attachments
 * stay ticked, the screenshot in both its covered and shown forms, and what
 * happened when it was sent. `queue.ts` owns it from the moment it cannot go.
 */

/**
 * `data-feedback-exclude` on the web, which `screenshot.web.ts` strips from its
 * copy of the page; dropped on native. Spread because `dataSet` is not in
 * React Native's props — the same widening `Icon.tsx` explains.
 */
const EXCLUDE_FROM_SCREENSHOT: Record<string, unknown> = { dataSet: { feedbackExclude: "true" } };

/** Below this the report rises from the bottom as a sheet. */
const SHEET_BELOW = 600;

type Phase = { kind: "editing" } | { kind: "sending" } | SubmitOutcome;

export function FeedbackDialog({
  report,
  onClose,
  startAt,
}: {
  report: OpenReport;
  onClose: () => void;
  /** Opens on a result, for the screen fixture (`features/e2e/DialogsFixture.tsx`). */
  startAt?: { kind: "offline" | "limited" | "failed"; saveFailed?: boolean };
}) {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const sheet = width < SHEET_BELOW;
  const online = useReachability() !== "offline";

  const [clientReportId] = useState(newClientReportId);
  // The log as it stood when the report opened: what "See it" shows is what goes.
  const [activity] = useState(() => formatActivity(recentActivity()));
  const [message, setMessage] = useState("");
  const [includeActivity, setIncludeActivity] = useState(true);
  const [includeShot, setIncludeShot] = useState(true);
  const [shot, setShot] = useState<ShotState>({ kind: "taking" });
  const [phase, setPhase] = useState<Phase>(startAt ? { kind: startAt.kind } : { kind: "editing" });
  const [saveFailed, setSaveFailed] = useState(startAt?.saveFailed === true);

  useEffect(() => {
    let live = true;
    void report.screenshot.then((masked) => {
      if (!live) return;
      setShot(masked === null ? { kind: "none" } : { kind: "ready", masked, shown: null, showingText: false });
    });
    return () => {
      live = false;
    };
  }, [report]);

  const showText = (next: boolean) => {
    if (shot.kind !== "ready") return;
    if (!next || shot.shown !== null) {
      setShot({ ...shot, showingText: next });
      return;
    }
    void captureScreen({ showText: true }).then((shown) => {
      setShot((now) => (now.kind === "ready" && shown !== null ? { ...now, shown, showingText: true } : now));
    });
  };

  const draft = (): FeedbackDraft => {
    const picture = shot.kind === "ready" && includeShot ? (shot.showingText && shot.shown ? shot.shown : shot.masked) : null;
    return {
      clientReportId,
      writerId: report.writerId,
      message: message.trim(),
      source: report.source,
      screen: report.screen,
      errorEventId: report.errorEventId,
      activity: includeActivity && activity !== "" ? activity : undefined,
      screenshot:
        picture === null ? undefined : { base64: bytesToBase64(picture.data), contentType: picture.contentType },
    };
  };

  const send = () => {
    // A failed "Send later" says nothing about how this try ends.
    setSaveFailed(false);
    setPhase({ kind: "sending" });
    void submit(draft(), { online }).then(setPhase, () => setPhase({ kind: "failed" }));
  };

  const editing = phase.kind === "editing" || phase.kind === "sending";
  // A tap outside never throws away words somebody typed.
  const dismissable = !editing || (message.trim() === "" && phase.kind === "editing");

  return (
    <Dialog
      title={
        editing
          ? report.errorEventId === undefined
            ? "Send feedback"
            : "Report this problem"
          : OUTCOME_COPY[phase.kind].title
      }
      onClose={onClose}
      dismissable={dismissable}
      sheet={sheet}
      scrimProps={EXCLUDE_FROM_SCREENSHOT}
      testID="feedback-dialog"
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        {editing ? (
          <FeedbackForm
            message={message}
            onMessage={setMessage}
            aboutError={report.errorEventId !== undefined}
            activity={activity}
            includeActivity={includeActivity}
            onIncludeActivity={setIncludeActivity}
            shot={shot}
            includeShot={includeShot}
            onIncludeShot={setIncludeShot}
            onShowText={showText}
            sending={phase.kind === "sending"}
            onCancel={onClose}
            onSend={send}
          />
        ) : (
          <Outcome
            phase={phase}
            onDone={onClose}
            onRetry={send}
            saveFailed={saveFailed}
            onLater={() => {
              setSaveFailed(false);
              enqueue(draft()).then(onClose, () => setSaveFailed(true));
            }}
            onDelete={() => {
              void discard(clientReportId, report.writerId).then(onClose);
            }}
          />
        )}
      </ScrollView>
    </Dialog>
  );
}

function Outcome({
  phase,
  saveFailed,
  onDone,
  onRetry,
  onLater,
  onDelete,
}: {
  phase: SubmitOutcome;
  saveFailed: boolean;
  onDone: () => void;
  onRetry: () => void;
  onLater: () => void;
  onDelete: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const copy = OUTCOME_COPY[phase.kind];
  return (
    <View style={styles.outcome} testID={`feedback-${phase.kind}`}>
      {/* A failed save replaces the outcome's line: two would say different things about the report. */}
      {saveFailed ? (
        <Text variant="paneSub" style={styles.problem} testID="feedback-save-failed">
          Couldn't save this report on this device. Try again, or send it later.
        </Text>
      ) : (
        <Text variant="paneSub" style={phase.kind === "failed" || phase.kind === "rejected" ? styles.problem : null}>
          {phase.kind === "sent"
            ? `Report ${phase.code}. We read every one. If we need more, we'll email you.`
            : copy.body}
        </Text>
      )}
      <DialogActions>
        {phase.kind === "failed" ? (
          <>
            <Button label="Send later" variant="dialog" onPress={onLater} testID="feedback-later" />
            <Button label="Try again" variant="dialogPrimary" onPress={onRetry} testID="feedback-retry" />
          </>
        ) : phase.kind === "offline" ? (
          <>
            <Button label="Delete report" variant="dialog" onPress={onDelete} testID="feedback-delete" />
            <Button label="Keep and close" variant="dialogPrimary" onPress={onDone} testID="feedback-keep" />
          </>
        ) : (
          <Button label="Done" variant="dialogPrimary" onPress={onDone} testID="feedback-done" />
        )}
      </DialogActions>
    </View>
  );
}

export const OUTCOME_COPY: Record<SubmitOutcome["kind"], { title: string; body: string }> = {
  sent: { title: "Thanks, we got it", body: "" },
  offline: {
    title: "You're offline",
    body: "Your report is saved on this device. It sends when you're back online and signed in to this account.",
  },
  limited: {
    title: "That's a lot of reports today",
    body: "You can send 10 a day. This one is saved on this device and sends from this account when there's room again.",
  },
  rejected: {
    title: "Couldn't send this report",
    body: "Something in it wasn't in a shape Context accepts, so nothing was sent.",
  },
  failed: { title: "Couldn't send", body: "Context didn't answer. Your report is still here." },
};

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    body: { paddingTop: 4 },
    outcome: { gap: 12 },
    problem: { color: colors.critText },
  });
