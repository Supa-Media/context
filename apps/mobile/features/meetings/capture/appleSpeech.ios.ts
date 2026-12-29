import { requireOptionalNativeModule } from "expo-modules-core";
import type { SpeechHost } from "./localSpeech";

export function linkWav(source: string, destination: string): boolean {
  return host?.linkMeetingWav?.(source, destination) === true;
}

const host = requireOptionalNativeModule<SpeechHost & { linkMeetingWav?(source: string, destination: string): boolean }>("ContextActivityKit");
export function speechHost(): SpeechHost | null {
  return host?.speechReady?.() === true ? host : null;
}
