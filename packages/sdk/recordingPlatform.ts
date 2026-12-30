import { capabilitiesFrom, getDesktopBridge } from "@context/desktop-bridge";
import {
  browserCanRecord, browserCanShareSystemAudio, browserSpeechSupported, connectBrowserDriver,
} from "@context/recordings/browser";
import { shellRecordings } from "./shellRecordings";
import type { RecordingScope, Recordings } from "./recordings";

export async function connect(scope: RecordingScope): Promise<Recordings> {
  const bridge = getDesktopBridge();
  if (bridge) {
    const answer = await Promise.resolve().then(() => bridge.capabilities()).catch(() => ({}));
    return shellRecordings(scope, bridge, capabilitiesFrom(answer));
  }
  const share = browserCanShareSystemAudio();
  return { ...connectBrowserDriver(scope), capabilities: {
    microphone: browserCanRecord(), systemAudio: share, systemAudioNeedsPicker: share,
    localSpeech: browserSpeechSupported(), retainAudio: true,
  } };
}
