import { createDictation } from "@context/sdk/dictation";
import type { SpeechPort } from "./phone/speech";

// The phone's account and consent sheet are bound by usePhoneSpeech.
export function bindDraftSpeech(_port: SpeechPort | null): void {}
export const createMessageDictation = () => createDictation();
