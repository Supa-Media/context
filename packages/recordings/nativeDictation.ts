import { requireOptionalNativeModule } from "expo-modules-core";
import { randomUUID } from "expo-crypto";
import { streamingDictation, type DictationOptions, type DictationEngine } from "./dictation";
import { phoneEngine } from "./phoneDictation";
import { phoneRecorder } from "./phoneRecorder";

export type { DictationEngine, DictationHandlers, DictationOptions } from "./dictation";

export function createDictation(options: DictationOptions = {}): DictationEngine & { requiresConsent: boolean } {
  const apple = requireOptionalNativeModule<{
    draftSpeechReady?(): boolean;
    draftSpeech(id: string, action: string): Promise<string>;
  }>("ContextRecordings");
  if (apple?.draftSpeechReady?.()) {
    return {
      ...streamingDictation(async (id, action) => JSON.parse(await apple.draftSpeech(id, action)), randomUUID, options),
      requiresConsent: false,
    };
  }
  if (options.toText) return {
    ...phoneEngine(phoneRecorder(options.busy), options.toText, options.status, options.onRevoke),
    requiresConsent: true,
  };
  return {
    available: false, requiresConsent: false, unavailable: "On-device dictation is unavailable.",
    open: handlers => handlers.error("unsupported"), finalize() {}, abandon() {},
  };
}
