import { requireOptionalNativeModule } from "expo-modules-core";
import type { SpeechHost } from "./localSpeech";

const host = requireOptionalNativeModule<SpeechHost>("ContextActivityKit");
export function speechHost(): SpeechHost | null {
  return host?.speechReady?.() === true ? host : null;
}
