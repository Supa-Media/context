// Web, Android and older binaries use the consent-gated cloud path.
import type { SpeechHost } from "./localSpeech";

export function linkWav(_source: string, _destination: string): boolean { return false; }

export function speechHost(): SpeechHost | null {
  return null;
}
