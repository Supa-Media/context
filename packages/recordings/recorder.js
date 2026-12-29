/**
 * @typedef {"idle" | "recording" | "paused" | "stopped"} RecorderState
 * @typedef {"start" | "pause" | "resume" | "stop"} RecorderAction
 */

/** Every state a recorder can be in. The order is the order it moves through. */
export const RECORDER_STATES = Object.freeze(
  /** @type {RecorderState[]} */ (["idle", "recording", "paused", "stopped"]),
);

/**
 * Where each state can go.
 *
 * Declared rather than derived from `nextRecorderState`, so the two are a pair
 * that can disagree — and the suite fails when they do. A table that was
 * computed from the function it is checking would agree with a broken function.
 */
export const RECORDER_TRANSITIONS = Object.freeze({
  idle: Object.freeze(["recording", "stopped"]),
  recording: Object.freeze(["paused", "stopped"]),
  paused: Object.freeze(["recording", "stopped"]),
  /** Reusable, but only by starting again — never by resuming. */
  stopped: Object.freeze(["recording"]),
});

/**
 * The next state, given what happened.
 *
 * @param {RecorderState} state
 * @param {RecorderAction} action
 * @returns {RecorderState} the new state, or the old one when the move is not
 *   available from here. Never throws.
 */
export function nextRecorderState(state, action) {
  switch (action) {
    case "start":
      // From `paused` too: a person who presses Record on a paused recorder
      // means "record", and refusing would leave a control that does nothing.
      return "recording";
    case "pause":
      return state === "recording" ? "paused" : state;
    case "resume":
      // Deliberately not from `stopped`. See the header.
      return state === "paused" ? "recording" : state;
    case "stop":
      return "stopped";
    default:
      return state;
  }
}

/**
 * Whether an input is open in this state.
 *
 * One function so that "is the microphone on" has one answer across a phone, a
 * browser, a menu bar dot and a hidden Electron window. The tray's indicator
 * and the screen's chip disagreeing about that is exactly the kind of thing
 * that makes a recorder untrustworthy.
 *
 * @param {RecorderState} state
 * @returns {boolean}
 */
export function isRecorderCapturing(state) {
  return state === "recording";
}
