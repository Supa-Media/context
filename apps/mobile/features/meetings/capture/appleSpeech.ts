// Web, Android and older binaries use the consent-gated cloud path.
import type { SpeechHost } from "./localSpeech";

export function speechHost(): SpeechHost | null {
  return null;
}
