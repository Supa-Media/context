import { useEffect } from "react";
import { useReachability } from "../offline/reachability";
import { FeedbackDialog } from "./FeedbackDialog";
import { drainQueue } from "./queue";
import { settleOldReports } from "./reportFiles";
import { useCanSendFeedback, useFeedbackTransport } from "./transport";
import { closeFeedback, useOpenFeedback } from "./request";
import { useAccountTelemetrySync } from "./useAccountTelemetrySync";
import { useAppVitals } from "../observability/useAppVitals";
import { useSendTimings } from "../observability/timing/useSendTimings";

/**
 * The one place the report dialog is drawn, mounted by the signed-in app
 * layout — so visitors to the homepage and shared links never get it.
 *
 * It also sends what is waiting on this device: once when the app opens, and
 * again whenever the device comes back online — and keeps the Privacy &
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
  useFeedbackTransport();
  const canReport = useCanSendFeedback();
  const report = useOpenFeedback();
  const reachability = useReachability();

  // At every start, online or not.
  useEffect(() => {
    void settleOldReports().catch(() => {});
  }, []);

  useEffect(() => {
    if (reachability !== "offline" && canReport) void drainQueue();
  }, [reachability, canReport]);

  return report === null ? null : (
    <FeedbackDialog key={report.openedAt} report={report} onClose={closeFeedback} />
  );
}
