import type { SpeechPort } from "./speech";

/** A browser listens with its own engine (`engine.web.ts`), and asks nobody. */
export const useLiveSpeech = (): SpeechPort | null => null;
