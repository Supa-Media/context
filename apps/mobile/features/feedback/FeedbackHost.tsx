import { useEffect } from "react";
import { useFlagAnswer } from "../flags/useFlag";
import { useReachability } from "../offline/reachability";
import { FeedbackDialog } from "./FeedbackDialog";
import { drainQueue, recallKeepOtherReports, setKeepOtherReports } from "./queue";
import { useCanSendFeedback, useFeedbackTransport } from "./transport";
import { closeFeedback, useOpenFeedback } from "./request";
import { useAccountTelemetrySync } from "./useAccountTelemetrySync";
import { useAppVitals } from "../observability/useAppVitals";
import { useSendTimings } from "../observability/timing/useSendTimings";

/** How often a report that failed while online is tried again, for as long as the app stays open. */
export const RETRY_EVERY_MS = 15 * 60 * 1000;

/**
 * The one place the report dialog is drawn, mounted by the signed-in app
 * layout — so visitors to the homepage and shared links never get it.
 *
 * It also sends what is waiting on this device: once when the app opens, again
 * whenever the device comes back online or the account changes, and every
 * fifteen minutes while the app stays open, for a report that failed while online — and keeps the Privacy &
 * feedback switches following the account, and the app's own vitals
 * (start time, load time, clean sessions) reaching the control plane and its
 * load times the gateway. A new
 * account's first touch is sent by the layout itself, above its gates.
 *
 * It no longer opens the "Context is in early beta" dialog on a first visit
 * (SUPA-199 step 1, the sign-in redo): the same words live in Settings →
 * Privacy & feedback, where the switches are, and nothing stands between a
 * new person and their workspace.
 */
export function FeedbackHost() {
  useAccountTelemetrySync();
  useAppVitals();
  useSendTimings();
  const account = useFeedbackTransport();
  const canReport = useCanSendFeedback();
  const report = useOpenFeedback();
  const reachability = useReachability();
  const keepOthers = useFlagAnswer("feedback.keep-others-on-sign-out");

  // Only while someone is signed in: signing out clears the flags before the last clear runs.
  useEffect(() => {
    if (account === null) return;
    if (keepOthers === undefined) void recallKeepOtherReports().catch(() => {});
    else setKeepOtherReports(keepOthers);
  }, [account, keepOthers]);

  useEffect(() => {
    if (reachability === "offline" || !canReport) return;
    void drainQueue();
    const retry = setInterval(() => void drainQueue(), RETRY_EVERY_MS);
    return () => clearInterval(retry);
  }, [reachability, canReport, account]);

  return report === null ? null : (
    <FeedbackDialog key={report.openedAt} report={report} onClose={closeFeedback} />
  );
}
