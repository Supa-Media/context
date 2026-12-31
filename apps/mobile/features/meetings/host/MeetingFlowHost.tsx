import { useImperativeHandle, type Ref } from "react";
import type { MeetingFlow } from "../useMeetingFlow";
import { useMeetingFlow } from "./useMeetingFlow";

export type FlowKeys = Pick<MeetingFlow, "startMeetingFlow" | "joinMeetingFlow">;

/** The rebuilt way to start a meeting, for a first load that hasn't got it: its presses are answered through `keys`. */
export function MeetingFlowHost({ keys, ...input }: Parameters<typeof useMeetingFlow>[0] & { keys: Ref<FlowKeys> }) {
  const { startMeetingFlow, joinMeetingFlow, sheet } = useMeetingFlow(input);
  useImperativeHandle(keys, () => ({ startMeetingFlow, joinMeetingFlow }), [startMeetingFlow, joinMeetingFlow]);
  return sheet;
}
