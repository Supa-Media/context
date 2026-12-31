import type { MeetingSession, MeetingState } from "../src/protocol.js";

/**
 * Whether this session captured nothing a note could hold — no transcript,
 * no typed notes. The mirror of `hasNothingCaptured` in `session.js`, and the
 * rule `controller.end()` checks before ever asking the gateway to finalize:
 * if this device already knows a session is empty, there is no request worth
 * making and no note the far end could write anyway.
 */
export function hasNothingCaptured(session: MeetingSession): boolean {
  return session.transcript.length === 0 && session.notes.trim() === "";
}

/** Whether this meeting is still capturing, for the persistent bar. */
export function isLive(state: MeetingState): boolean {
  return state === "recording" || state === "paused";
}
