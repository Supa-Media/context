export type RecorderState = "idle" | "recording" | "paused" | "stopped"
export type RecorderAction = "start" | "pause" | "resume" | "stop"
export const RECORDER_STATES: readonly RecorderState[]
export const RECORDER_TRANSITIONS: Readonly<Record<RecorderState, readonly RecorderState[]>>
export function nextRecorderState(state: RecorderState, action: RecorderAction): RecorderState
export function isRecorderCapturing(state: RecorderState): boolean
