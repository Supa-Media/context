import { RedoSummary as Redo } from "../../console/plugins/bundledEverywhere";
import type { MeetingSummary } from "../useMeetingSummary";

/** Context's part of Redo summary: who writes it, which is the gateway. */
export function RedoSummary({ summary }: { summary: MeetingSummary }) {
  return <Redo writing={summary.pending} message={summary.message} onRedo={summary.redo} />;
}
