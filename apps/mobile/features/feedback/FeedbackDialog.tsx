import { useEffect, useRef, useState } from "react";
import { Dialog, DialogActions } from "../design/components/Dialog";
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { useThemedStyles, type Colors } from "../design/theme";
import { currentAccount } from "../offline/account";
import { useReachability } from "../offline/reachability";
import { formatActivity, recentActivity } from "../observability/activity";
import { FeedbackForm, type ShotState } from "./FeedbackForm";
import { bytesToBase64, newClientReportId, type FeedbackDraft } from "./model";
import { discard, onReportSettled, submit, type Settled, type SubmitOutcome } from "./queue";
import { captureScreen } from "./screenshot";
import { feedbackAccount } from "./transport";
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

export function FeedbackDialog({ report, onClose }: { report: OpenReport; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const sheet = width < SHEET_BELOW;
  const online = useReachability() !== "offline";

  const [clientReportId] = useState(newClientReportId);
  // The account the report was opened in, kept with it wherever it waits.
  const [account, setAccount] = useState(feedbackAccount);
  // The log as it stood when the report opened: what "See it" shows is what goes.
  const [activity] = useState(() => formatActivity(recentActivity()));
  const [message, setMessage] = useState("");
  const [includeActivity, setIncludeActivity] = useState(true);
  const [includeShot, setIncludeShot] = useState(true);
  const [shot, setShot] = useState<ShotState>({ kind: "taking" });
  const [phase, setPhase] = useState<Phase>({ kind: "editing" });

  // A retry behind the dialog can send, or be refused, a report it still calls
  // waiting. Its answer then wins: there is nothing left to delete or retry.
  const [settled, setSettled] = useState<Settled | null>(null);
  useEffect(
    () =>
      onReportSettled((id, outcome) => {
        if (id === clientReportId) setSettled(outcome);
      }),
    [clientReportId],
  );
  const shown: Phase = settled ?? phase;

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

  const draft = (writtenIn: string | null): FeedbackDraft => {
    const picture = shot.kind === "ready" && includeShot ? (shot.showingText && shot.shown ? shot.shown : shot.masked) : null;
    return {
      clientReportId,
      account: writtenIn ?? undefined,
      writerId: currentAccount() ?? undefined,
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
    setPhase({ kind: "sending" });
    // Not known yet as it opened: the first send settles it, and Try again keeps it.
    const writtenIn = account ?? feedbackAccount();
    setAccount(writtenIn);
    void submit(draft(writtenIn), { online }).then(setPhase, () => setPhase({ kind: "failed", saved: false }));
  };

  const editing = shown.kind === "editing" || shown.kind === "sending";
  // A tap outside never throws away words somebody typed, nor a report this device could not keep.
  const dismissable = editing
    ? message.trim() === "" && shown.kind === "editing"
    : shown.kind !== "failed" || shown.saved;

  return (
    <Dialog
      title={
        editing
          ? report.errorEventId === undefined
            ? "Send feedback"
            : "Report this problem"
          : outcomeCopy(shown).title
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
            sending={shown.kind === "sending"}
            onCancel={onClose}
            onSend={send}
          />
        ) : (
          <Outcome
            phase={shown}
            onDone={onClose}
            onRetry={send}
            onDelete={() => {
              void discard(clientReportId).then(onClose, onClose);
            }}
          />
        )}
      </ScrollView>
    </Dialog>
  );
}

function Outcome({
  phase,
  onDone,
  onRetry,
  onDelete,
}: {
  phase: SubmitOutcome;
  onDone: () => void;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const copy = outcomeCopy(phase);
  const failed = phase.kind === "failed";
  const kept = phase.kind === "offline" || (phase.kind === "failed" && phase.saved);
  // The Send button that had the keyboard is gone by now: hand it to the main
  // answer, so Enter has something to press. The browser only.
  const outcome = useRef<View>(null);
  const main = failed ? "feedback-retry" : kept ? "feedback-keep" : "feedback-done";
  useEffect(() => {
    if (typeof document === "undefined") return;
    (outcome.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>(`[data-testid="${main}"]`)?.focus();
  }, [main]);
  return (
    <View ref={outcome} style={styles.outcome} testID={`feedback-${phase.kind}`}>
      <Text variant="paneSub" style={failed || phase.kind === "rejected" ? styles.problem : null}>
        {phase.kind === "sent"
          ? `Report ${phase.code}. We read every one. If we need more, we'll email you.`
          : copy.body}
      </Text>
      <DialogActions>
        {/* Direct children, not a fragment: DialogActions counts them to stack three on a phone. */}
        {failed || kept ? (
          <Button label="Delete report" variant="dialog" onPress={onDelete} testID="feedback-delete" />
        ) : null}
        {kept ? (
          <Button
            label="Keep and close"
            variant={failed ? "dialog" : "dialogPrimary"}
            onPress={onDone}
            testID="feedback-keep"
          />
        ) : null}
        {failed ? <Button label="Try again" variant="dialogPrimary" onPress={onRetry} testID="feedback-retry" /> : null}
        {!failed && !kept ? (
          <Button label="Done" variant="dialogPrimary" onPress={onDone} testID="feedback-done" />
        ) : null}
      </DialogActions>
    </View>
  );
}

export const OUTCOME_COPY: Record<SubmitOutcome["kind"], { title: string; body: string }> = {
  sent: { title: "Thanks, we got it", body: "" },
  offline: {
    title: "You're offline",
    body: "Your report is saved on this device and sends when you're back online.",
  },
  limited: {
    title: "That's a lot of reports today",
    body: "You can send 10 a day. This one is saved on this device and sends when there's room again.",
  },
  rejected: {
    title: "Couldn't send this report",
    body: "Something in it wasn't in a shape Context accepts, so nothing was sent.",
  },
  failed: {
    title: "Couldn't send yet",
    body: "Your report is saved on this device. We'll keep trying to send it.",
  },
};

/** A failed report this device had no room for: only this dialog still holds it. */
const NOT_SAVED = {
  title: "Couldn't send",
  body: "This device couldn't save your report either. Keep this open and try again.",
};

function outcomeCopy(phase: SubmitOutcome): { title: string; body: string } {
  return phase.kind === "failed" && !phase.saved ? NOT_SAVED : OUTCOME_COPY[phase.kind];
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    body: { paddingTop: 4 },
    outcome: { gap: 12 },
    problem: { color: colors.critText },
  });
