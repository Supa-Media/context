import { meetingScreens } from "../../console/plugins/bundledScreens";
import type { MeetingSummary } from "../useMeetingSummary";

/** Context's part of Redo summary: who writes it, which is the gateway. */
export function RedoSummary({ summary }: { summary: MeetingSummary }) {
  const { RedoSummary: Redo } = meetingScreens();
  return <Redo writing={summary.pending} message={summary.message} onRedo={summary.redo} />;
}
