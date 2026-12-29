import { requireOptionalNativeModule } from "expo-modules-core";

interface AppleSpeech {
  speechReady(): boolean;
  authorizeSpeech(): Promise<boolean>;
  recognizeMeeting(wav: string): Promise<string | null>;
  linkMeetingWav?(source: string, destination: string): boolean;
}

// The previous app binary shipped the same selectors on its widget module.
const host = requireOptionalNativeModule<AppleSpeech>("ContextRecordings")
  ?? requireOptionalNativeModule<AppleSpeech>("ContextActivityKit");

export function linkWav(source: string, destination: string): boolean {
  return host?.linkMeetingWav?.(source, destination) === true;
}

export function speechHost() {
  return host?.speechReady?.() === true ? host : null;
}
