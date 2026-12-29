import type { DictationEngine } from "@context/recordings/dictation";
export type { DictationEngine, DictationHandlers } from "@context/recordings/dictation";

// The native note editor uses keyboard dictation. Message boxes use the SDK.
export const KEYBOARD_MIC =
  "Your keyboard already has a microphone key, and it types straight into the note.";

export function createDictationEngine(): DictationEngine {
  return {
    available: false,
    unavailable: KEYBOARD_MIC,
    open: (handlers) => handlers.error("unsupported"),
    finalize: () => {},
    abandon: () => {},
  };
}
