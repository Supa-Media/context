import type { AudioSpool } from "@context/recordings/spoolShared";
import type { AppRecorder as OfferedRecorder } from "@context/sdk/recordings";

export type { CaptureOptions, RecorderCapability, RecorderError, RecorderState } from "@context/sdk/recordings";

/** The recorder an app is offered, and what only Context may hold beside it. */
export interface AppRecorder extends OfferedRecorder {
  /** The signed-out demo's tab-only retry queue, never mixed with device storage. It can read audio back. */
  visitorAudio?: { spool: AudioSpool; current(): boolean };
}
