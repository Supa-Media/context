import { connectNativeDriver } from "@context/recordings/expo";
import { speechHost } from "@context/recordings/expo/apple";
import type { RecordingScope, Recordings } from "./recordings";

export async function connect(scope: RecordingScope): Promise<Recordings> {
  const service = await connectNativeDriver(scope);
  return { ...service, capabilities: {
    microphone: true, systemAudio: false, systemAudioNeedsPicker: false,
    localSpeech: !!speechHost(), retainAudio: true,
  } };
}
